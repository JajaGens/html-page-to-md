import { describe, expect, it } from 'vitest';
import {
  getSelectionState,
  processCurrentPage,
  processCurrentSelection,
} from './processor';
import {
  MAX_DOCUMENT_NODES,
  MAX_DOCUMENT_TEXT_LENGTH,
  RESOURCE_LIMIT_ERROR,
} from './shared/limits';

describe('processCurrentPage', () => {
  it('extracts the main content, keeps GFM structures, and does not mutate the page', () => {
    document.head.innerHTML = `
      <title>Article</title>
      <meta name="description" content="A test article">
      <link rel="canonical" href="/article">
    `;
    document.body.innerHTML = `
      <nav>Navigation should disappear</nav>
      <main>
        <article>
          <h1>Useful article</h1>
          <p>A paragraph with <a href="/next">a link</a>.</p>
          <ul><li>One</li><li>Two</li></ul>
          <table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>B</td></tr></tbody></table>
          <pre><code>const answer = 42;</code></pre>
        </article>
      </main>
      <aside>Sidebar should disappear</aside>
    `;
    const before = document.documentElement.outerHTML;

    const result = processCurrentPage();

    expect(result.metadata.metaDescription).toBe('A test article');
    expect(result.metadata.canonical).toBe(
      new URL('/article', document.location.href).href,
    );
    expect(result.markdown).toContain('# Useful article');
    expect(result.markdown).toContain(
      `[a link](${new URL('/next', document.location.href).href})`,
    );
    expect(result.markdown).toMatch(/-\s+One/u);
    expect(result.markdown).toContain('| Name | Value |');
    expect(result.markdown).toContain('const answer = 42;');
    expect(result.markdown).not.toContain('Navigation should disappear');
    expect(result.markdown).not.toContain('Sidebar should disappear');
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it('rejects a page whose DOM node count exceeds the processing budget', () => {
    document.head.innerHTML = '<title>Large DOM</title>';
    document.body.innerHTML = `<main><article><h1>Large DOM</h1><p>Content.</p></article></main>`;
    const root = document.querySelector('article');
    if (!root) throw new Error('Test fixture is incomplete');
    for (let index = 0; index <= MAX_DOCUMENT_NODES; index += 1) {
      root.appendChild(document.createElement('span'));
    }

    expect(() => processCurrentPage()).toThrow(RESOURCE_LIMIT_ERROR);
  });

  it('rejects page text larger than the processing budget', () => {
    document.head.innerHTML = '<title>Large text</title>';
    document.body.innerHTML = `
      <main><article><h1>Large text</h1><p>${'x'.repeat(
        MAX_DOCUMENT_TEXT_LENGTH + 1,
      )}</p></article></main>
    `;

    expect(() => processCurrentPage()).toThrow(RESOURCE_LIMIT_ERROR);
  });

  it('keeps highlighted code inside a fence longer than embedded backticks', () => {
    document.head.innerHTML = '<title>Highlighted code article</title>';
    const embeddedFence = '`'.repeat(3);
    const code = [
      'const marker = 1;',
      embeddedFence,
      '<svg onload="alert(1)">',
      embeddedFence,
    ].join('\n');
    const escapedCode = code
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Highlighted code article</h1>
          <p>${'This article contains a highlighted code sample and enough narrative text for the reader extractor to keep it. '.repeat(10)}</p>
          <div class="highlight-source-js"><pre><code>${escapedCode}</code></pre></div>
        </article>
      </main>
    `;

    const result = processCurrentPage();
    const safeFence = '`'.repeat(4);

    expect(result.markdown).toContain(`${safeFence}js`);
    expect(result.markdown).toContain(
      `${safeFence}js\nconst marker = 1;\n${embeddedFence}\n<svg onload="alert(1)">\n${embeddedFence}\n${safeFence}`,
    );
  });

  it('keeps a meaningful article footer but removes the global site footer', () => {
    document.head.innerHTML = '<title>Article with notes</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Article with notes</h1>
          <p>${'This is the main article prose with enough context for Readability to select the semantic boundary. '.repeat(12)}</p>
          <footer class="article-notes">
            <h2>Источники и примечания</h2>
            <p>Редакционная заметка, относящаяся к этому материалу.</p>
            <a href="/source">Источник материала</a>
          </footer>
        </article>
      </main>
      <footer class="site-footer">Глобальная навигация сайта</footer>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Источники и примечания');
    expect(result.markdown).toContain('Редакционная заметка');
    expect(result.markdown).toContain('Источник материала');
    expect(result.markdown).not.toContain('Глобальная навигация сайта');
  });

  it('keeps the highest-resolution safe srcset candidate when src is absent', () => {
    document.head.innerHTML = '<title>Responsive image article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Responsive image article</h1>
          <p>${'This article has enough narrative text for the image to remain part of the extracted content. '.repeat(10)}</p>
          <img
            alt="Responsive hero"
            srcset="/images/hero-small.jpg 480w, /images/hero-large.jpg 1200w"
          >
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain(
      `![Responsive hero](${new URL('/images/hero-large.jpg', document.location.href).href})`,
    );
    expect(result.markdown).not.toContain('srcset');
  });

  it('rejects unsafe srcset candidates and falls back to a valid image URL', () => {
    document.head.innerHTML = '<title>Safe responsive image article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Safe responsive image article</h1>
          <p>${'This article contains a responsive image and enough prose to make it part of the reader content. '.repeat(10)}</p>
          <img
            alt="Safe image"
            srcset="javascript:alert(1) 1x, /images/safe.png 2x"
          >
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain(
      `![Safe image](${new URL('/images/safe.png', document.location.href).href})`,
    );
    expect(result.markdown).not.toContain('javascript:');
  });

  it('resolves content URLs against document.baseURI without changing page URL metadata', () => {
    document.head.innerHTML = `
      <base href="https://cdn.example.test/assets/">
      <title>Base URI article</title>
      <link rel="canonical" href="canonical-page">
    `;
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Base URI article</h1>
          <p>${'This article verifies that relative links and images use the document base URI rather than the current page URL. '.repeat(10)}</p>
          <p><a href="docs/source">Source documentation</a></p>
          <img src="images/hero.png" alt="Base URI hero">
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.metadata.url).toBe(document.location.href);
    expect(result.metadata.canonical).toBe(
      'https://cdn.example.test/assets/canonical-page',
    );
    expect(result.markdown).toContain(
      '[Source documentation](https://cdn.example.test/assets/docs/source)',
    );
    expect(result.markdown).toContain(
      '![Base URI hero](https://cdn.example.test/assets/images/hero.png)',
    );
  });

  it('removes breadcrumb trails immediately before and after the primary H1', () => {
    document.head.innerHTML = '<title>Useful article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <div class="page-trail" aria-label="Breadcrumb">
            <a href="/">Home</a><span> › </span>
            <a href="/guides">Guides</a><span> › </span>
            <a href="/guides/article">Current article</a>
          </div>
          <h1>Useful article</h1>
          <div class="after-trail" itemtype="https://schema.org/BreadcrumbList">
            <a href="/">Home</a><span> / </span>
            <a href="/guides/article">Current article</a>
          </div>
          <p>${'This is the primary article prose with enough detail to remain in the reader export. '.repeat(12)}</p>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('# Useful article');
    expect(result.markdown).not.toContain('Current article');
    expect(result.markdown).not.toContain('Home');
    expect(result.markdown).not.toContain('Guides');
  });

  it('keeps a normal list of article links that is not a breadcrumb trail', () => {
    document.head.innerHTML = '<title>Link list article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Link list article</h1>
          <p>${'This article introduces a useful set of references for the reader and explains how to use them. '.repeat(8)}</p>
          <h2>References</h2>
          <ul>
            <li><a href="/reference-one">Reference one</a></li>
            <li><a href="/reference-two">Reference two</a></li>
            <li><a href="/reference-three">Reference three</a></li>
          </ul>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('## References');
    expect(result.markdown).toContain('Reference one');
    expect(result.markdown).toContain('Reference three');
  });

  it('removes standalone CTA links but keeps ordinary prose links', () => {
    document.head.innerHTML = '<title>CTA article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>CTA article</h1>
          <p>${'The article body contains enough narrative content to separate controls from the useful text. '.repeat(10)}</p>
          <p><a class="share-action" href="#share">Поделиться</a></p>
          <p><a href="/shopping">К покупкам</a></p>
          <p><a aria-label="balance-action" href="/balance">Проверить баланс</a></p>
          <p>Continue reading <a href="/shopping">К покупкам</a> in this sentence.</p>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).not.toContain('Поделиться');
    expect(result.markdown).not.toContain('Проверить баланс');
    expect(result.markdown).not.toMatch(/^\[К покупкам\]\(/mu);
    expect(result.markdown).toContain('Continue reading');
    expect(result.markdown).toContain('[К покупкам]');
  });

  it('removes decorative SVGs without discarding surrounding content', () => {
    document.head.innerHTML = '<title>SVG article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>SVG article</h1>
          <p>${'This article has useful prose and a decorative control icon that should not become Markdown content. '.repeat(10)}</p>
          <span class="rating-icon"><svg viewBox="0 0 10 10"><path d="M0 0h10v10H0z"></path></svg></span>
          <p>Final content paragraph remains available to the reader.</p>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Final content paragraph');
    expect(result.markdown).not.toContain('rating-icon');
    expect(result.markdown).not.toContain('<svg');
  });

  it('does not export raw HTML or SVG from a headerless table', () => {
    document.head.innerHTML = '<title>Unsafe table article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Unsafe table article</h1>
          <p>${'This article contains a malformed table and enough prose to keep the fixture in the main content. '.repeat(10)}</p>
          <table data-raw="keep-out">
            <tr>
              <td>
                <svg aria-label="Dangerous graphic">
                  <a xlink:href="javascript:alert(1)"><text>Danger</text></a>
                </svg>
              </td>
              <td><a href="javascript:alert(2)" onclick="alert(3)">Unsafe link</a></td>
            </tr>
          </table>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).not.toContain('<table');
    expect(result.markdown).not.toContain('<svg');
    expect(result.markdown).not.toContain('xlink:href');
    expect(result.markdown).not.toContain('javascript:');
    expect(result.markdown).not.toContain('onclick');
    expect(result.markdown).toContain('Unsafe link');
  });

  it('keeps a legitimate GFM table while removing unsafe attributes', () => {
    document.head.innerHTML = '<title>Safe table article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Safe table article</h1>
          <p>${'This article contains a normal table and enough narrative text for it to remain in the reader export. '.repeat(10)}</p>
          <table data-raw="remove-me">
            <thead><tr><th>Name</th><th>Value</th></tr></thead>
            <tbody><tr><td>One</td><td><a href="/value" data-track="remove-me">Two</a></td></tr></tbody>
          </table>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('| Name | Value |');
    expect(result.markdown).toContain('| One | [Two](');
    expect(result.markdown).not.toContain('data-track');
    expect(result.markdown).not.toContain('data-raw');
  });

  it('escapes HTML-looking literal text and Markdown attributes', () => {
    document.head.innerHTML = '<title>Literal markup article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Literal markup article</h1>
          <p>${'This article contains text that resembles HTML and enough prose to remain in the reader export. '.repeat(10)}</p>
          <p>&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=alert(2)&gt;</p>
          <img alt="&lt;script&gt;alert(3)&lt;/script&gt;" title="&lt;svg onload=alert(4)&gt;" src="/safe.png">
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(result.markdown).not.toContain('<script>');
    expect(result.markdown).not.toContain('<img src=x');
    expect(result.markdown).not.toContain('<svg onload=');
  });

  it('does not serialize untrusted link and image titles into Markdown syntax', () => {
    document.head.innerHTML = '<title>Title safety article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Title safety article</h1>
          <p>${'This article contains titled links and images with enough narrative text for the reader export. '.repeat(10)}</p>
          <p>
            <a id="titled-link" href="/safe-link">Safe link</a>
            <img id="titled-image" alt="Safe image" src="/safe-image.png">
          </p>
        </article>
      </main>
    `;
    const maliciousTitle =
      String.raw`safe \" )` + '\n[Injected](javascript:alert(1))';
    document
      .querySelector('#titled-link')
      ?.setAttribute('title', maliciousTitle);
    document
      .querySelector('#titled-image')
      ?.setAttribute('title', maliciousTitle);

    const result = processCurrentPage();

    expect(result.markdown).toContain(
      `[Safe link](${new URL('/safe-link', document.location.href).href})`,
    );
    expect(result.markdown).toContain(
      `![Safe image](${new URL('/safe-image.png', document.location.href).href})`,
    );
    expect(result.markdown).not.toContain('"safe \\\\" )');
    expect(result.markdown).not.toContain('[Injected]');
    expect(result.markdown).not.toContain('javascript:alert(1)');
  });

  it('deduplicates repeated destination links inside product cards and keeps different links', () => {
    const cards = Array.from({ length: 3 }, (_, index) => `
      <div class="product-card">
        <a class="product-image" href="/product-${index}">
          <img src="/product-${index}.jpg" alt="Product ${index}">
        </a>
        <a class="product-title" href="/product-${index}">Product ${index}</a>
        <a class="brand-link" href="/brand-${index}">Brand ${index}</a>
      </div>
    `).join('');

    document.head.innerHTML = '<title>Products article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Products article</h1>
          <p>${'This article describes the products and provides enough narrative context for the card grid to be part of the content. '.repeat(10)}</p>
          <section>
            <h2>Included products</h2>
            <div class="grid">${cards}</div>
          </section>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Included products');
    expect(result.markdown).toContain('[Product 0]');
    expect(result.markdown).toContain('[Brand 0]');
    expect(
      result.markdown.match(/\]\(http:\/\/localhost:3000\/product-0\)/gu),
    ).toHaveLength(1);
  });

  it('falls back to article content when Readability cannot parse the page', () => {
    document.head.innerHTML = '<title>Small page</title>';
    document.body.innerHTML = '<article><p>Short but meaningful content.</p></article>';

    const result = processCurrentPage();

    expect(result.markdown).toContain('Short but meaningful content.');
  });

  it('recovers adjacent content sections when Readability selects only a dense child', () => {
    const instruction =
      'Подробное объяснение действия с полезными рекомендациями и последовательными шагами. '.repeat(
        5,
      );

    document.head.innerHTML = '<title>Recipe component</title>';
    document.body.innerHTML = `
      <nav>Site navigation should disappear</nav>
      <div class="page-layout">
        <div class="content-column">
          <h1>Шакшука</h1>
          <div class="intro-block">
            <p>${'Полезное описание блюда и его особенностей. '.repeat(6)}</p>
          </div>
          <div class="ingredients-block">
            <h2>Список продуктов</h2>
            <ul>
              <li>Яйца – 4 шт.</li>
              <li>Томаты – 2 шт.</li>
              <li>Сладкий перец – 1 шт.</li>
              <li>Лук – 1 шт.</li>
            </ul>
          </div>
          <div class="product-block">
            <h2>Вам понадобится</h2>
            <p><a href="/product-a">Яйцо продукта A</a> — 259 рублей</p>
            <p><a href="/product-b">Яйцо продукта B</a> — 110 рублей</p>
          </div>
          <div class="steps-block">
            <h2>Пошаговый рецепт</h2>
            <div class="steps">
              ${Array.from(
                { length: 6 },
                (_, index) =>
                  `<p><strong>Шаг ${index + 1}</strong>. ${instruction}</p>`,
              ).join('')}
            </div>
          </div>
        </div>
      </div>
      <aside>Unrelated sidebar content should disappear</aside>
      <footer>Unrelated footer content should disappear</footer>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Шакшука');
    expect(result.markdown).toContain('Список продуктов');
    expect(result.markdown).toContain('Вам понадобится');
    expect(result.markdown).toContain('Пошаговый рецепт');
    expect(result.markdown).toContain('Яйцо продукта A');
    expect(result.markdown).not.toContain('Site navigation should disappear');
    expect(result.markdown).not.toContain(
      'Unrelated sidebar content should disappear',
    );
    expect(result.markdown).not.toContain(
      'Unrelated footer content should disappear',
    );
  });

  it('does not expand an explicit article into separate page components', () => {
    document.head.innerHTML = '<title>Article boundaries</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Primary story</h1>
          <p>${'Primary story body. '.repeat(100)}</p>
        </article>
        <section>
          <h2>Extra reading</h2>
          <p><a href="/other">Unrelated story</a> with a short teaser.</p>
        </section>
        <section>
          <h2>Reader discussion</h2>
          <p>${'A comment that is not part of the story. '.repeat(30)}</p>
        </section>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Primary story');
    expect(result.markdown).toContain('Primary story body');
    expect(result.markdown).not.toContain('Extra reading');
    expect(result.markdown).not.toContain('Unrelated story');
    expect(result.markdown).not.toContain('Reader discussion');
  });

  it('does not expand the article with a trailing repeated card grid', () => {
    const cards = Array.from(
      { length: 8 },
      (_, index) => `
        <div class="recommendation-card">
          <a href="/other-${index}">
            <img src="/other-${index}.jpg" alt="Other article ${index}">
            <span>Other article ${index}: a short useful teaser</span>
          </a>
        </div>
      `,
    ).join('');
    const prose =
      'This is a substantial article paragraph with context, examples, and useful information for the reader. '.repeat(
        12,
      );

    document.head.innerHTML = '<title>Primary article</title>';
    document.body.innerHTML = `
      <main>
        <div class="content-shell">
          <h1>Primary article</h1>
          <div class="article-body">
            <p>${prose}</p>
            <p>${prose}</p>
          </div>
          <section>
            <h2>Другие акции</h2>
            <div>${cards.replaceAll('recommendation-card', 'tile')}</div>
          </section>
        </div>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Primary article');
    expect(result.markdown).toContain('substantial article paragraph');
    expect(result.markdown).not.toContain('Другие акции');
    expect(result.markdown).not.toContain('Other article 0');
  });

  it('keeps an ordinary prose continuation next to the selected content', () => {
    const prose =
      'This is a substantial article paragraph with context, examples, and useful information for the reader. '.repeat(
        12,
      );

    document.head.innerHTML = '<title>Long article</title>';
    document.body.innerHTML = `
      <main>
        <div class="content-shell">
          <h1>Long article</h1>
          <div class="article-introduction"><p>${prose}</p></div>
          <div class="article-continuation"><p>${prose}</p></div>
        </div>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown.match(/substantial article paragraph/gu)?.length).toBeGreaterThan(12);
  });

  it('does not let an embedded repeated card grid authorize expansion', () => {
    const prose =
      'This is a substantial article paragraph with context, examples, and useful information for the reader. '.repeat(
        12,
      );
    const products = Array.from(
      { length: 4 },
      (_, index) => `
        <div class="product-card">
          <a href="/product-${index}">
            <img src="/product-${index}.jpg" alt="Product ${index}">
            <span>Product ${index} — 200 ₽</span>
          </a>
        </div>
      `,
    ).join('');

    document.head.innerHTML = '<title>Catalog article</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Catalog article</h1>
          <p>${prose}</p>
          <section class="products">
            <h2>Products</h2>
            <div class="grid">${products}</div>
          </section>
          <p>${prose}</p>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Products');
    expect(result.markdown).toContain('Product 0');
  });

  it('keeps a card grid inside the main boundary when prose continues after it', () => {
    const prose =
      'This promotion explains the offer, its conditions, and the products available to the reader. '.repeat(
        8,
      );
    const products = Array.from(
      { length: 7 },
      (_, index) => `
        <div class="product-card">
          <a href="/catalog/product-${index}">
            <img src="/product-${index}.jpg" alt="Product ${index}">
            <span>Product ${index}</span>
          </a>
          <span>${100 + index},00 ₽</span>
        </div>
      `,
    ).join('');
    const recommendations = Array.from(
      { length: 5 },
      (_, index) => `
        <div class="promotion-card">
          <a href="/stocks/other-${index}">
            <img src="/other-${index}.jpg" alt="Other promotion ${index}">
            <span>Other promotion ${index}</span>
          </a>
        </div>
      `,
    ).join('');

    document.head.innerHTML = '<title>Offer with products</title>';
    document.body.innerHTML = `
      <main>
        <div class="content-shell">
          <h1>Offer with products</h1>
          <p>${prose}</p>
          <section>
            <h2>Promotional products</h2>
            <div class="products">${products}</div>
          </section>
          <p>${prose}</p>
          <section>
            <h2>More offers</h2>
            <div class="recommendations">${recommendations}</div>
          </section>
        </div>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Promotional products');
    expect(result.markdown).toContain('Product 0');
    expect(result.markdown).toContain('Product 6');
    expect(result.markdown).toContain('This promotion explains the offer');
    expect(result.markdown).not.toContain('More offers');
    expect(result.markdown).not.toContain('Other promotion 0');
  });

  it('keeps recommendation-shaped cards inside an explicit article boundary', () => {
    const products = Array.from(
      { length: 4 },
      (_, index) => `
        <div class="product-card">
          <a href="/catalog/product-${index}">
            <img src="/product-${index}.jpg" alt="Product ${index}">
            <span>Product ${index}</span>
          </a>
        </div>
      `,
    ).join('');

    document.head.innerHTML = '<title>Article with cards</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Article with cards</h1>
          <p>${'This article describes the offer and provides enough context for the reader. '.repeat(10)}</p>
          <section>
            <h2>Included products</h2>
            <div class="products">${products}</div>
          </section>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Included products');
    expect(result.markdown).toContain('Product 0');
    expect(result.markdown).toContain('Product 3');
  });

  it('removes a repeated card grid that follows an explicit article boundary', () => {
    const recommendations = Array.from(
      { length: 5 },
      (_, index) => `
        <div class="recommendation-card">
          <a href="/stocks/other-${index}">
            <img src="/other-${index}.jpg" alt="Other offer ${index}">
            <span>Other offer ${index}</span>
          </a>
        </div>
      `,
    ).join('');

    document.head.innerHTML = '<title>Article with external recommendations</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Primary article</h1>
          <p>${'The primary article contains enough narrative detail to define its semantic boundary. '.repeat(12)}</p>
        </article>
        <section>
          <h2>More offers</h2>
          <div class="recommendations">${recommendations}</div>
        </section>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Primary article');
    expect(result.markdown).not.toContain('More offers');
    expect(result.markdown).not.toContain('Other offer 0');
  });

  it('does not classify repeated cards with only two destinations as recommendations', () => {
    const cards = Array.from(
      { length: 6 },
      (_, index) => `
        <div class="card">
          <a href="/product-${index % 2}">
            <img src="/product-${index % 2}.jpg" alt="Product ${index % 2}">
            <span>Product ${index}</span>
          </a>
        </div>
      `,
    ).join('');

    document.head.innerHTML = '<title>Two destinations</title>';
    document.body.innerHTML = `
      <main>
        <div class="content-shell">
          <h1>Two destinations</h1>
          <p>${'This article contains enough prose to establish the main content boundary. '.repeat(10)}</p>
          <section>
            <h2>Repeated links</h2>
            <div>${cards}</div>
          </section>
        </div>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Repeated links');
    expect(result.markdown).toContain('Product 0');
  });

  it('does not remove a plain list of links as a card grid', () => {
    const links = Array.from(
      { length: 5 },
      (_, index) => `<li><a href="/topic-${index}">Topic ${index}</a></li>`,
    ).join('');

    document.head.innerHTML = '<title>Link list</title>';
    document.body.innerHTML = `
      <main>
        <div class="content-shell">
          <h1>Link list</h1>
          <p>${'This is a prose article with enough context to make the boundary meaningful. '.repeat(10)}</p>
          <section>
            <h2>Topics</h2>
            <ul>${links}</ul>
          </section>
        </div>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toContain('Topics');
    expect(result.markdown).toContain('Topic 0');
  });

  it('recognizes image-free high-link-density cards by their repeated structure', () => {
    const cards = Array.from(
      { length: 4 },
      (_, index) => `
        <div class="text-card">
          <a href="/related-${index}">Related item ${index}</a>
        </div>
      `,
    ).join('');

    document.head.innerHTML = '<title>Text card recommendations</title>';
    document.body.innerHTML = `
      <main>
        <div class="content-shell">
          <h1>Text card recommendations</h1>
          <p>${'The primary article contains enough narrative prose before the related items. '.repeat(10)}</p>
          <section>
            <h2>Related items</h2>
            <div class="grid">${cards}</div>
          </section>
        </div>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).not.toContain('Related items');
    expect(result.markdown).not.toContain('Related item 0');
  });

  it('restores one primary H1 when Readability omits or demotes the source heading', () => {
    document.head.innerHTML = `
      <title>Universal page heading | Example site</title>
    `;
    document.body.innerHTML = `
      <header><h1>Example site</h1></header>
      <nav><h1>Navigation heading</h1><a href="/">Home</a></nav>
      <main>
        <div class="page-heading"><h1>Universal page heading</h1></div>
        <article>
          <h2>Section that Readability may retain</h2>
          <p>${'This is the substantial primary page content with useful details. '.repeat(12)}</p>
          <p>Final paragraph of the primary page.</p>
        </article>
      </main>
      <aside><h1>Related content heading</h1><p>Unrelated sidebar.</p></aside>
    `;

    const result = processCurrentPage();
    const primaryHeadings = result.markdown.match(/^# (.+)$/gmu) ?? [];

    expect(primaryHeadings).toHaveLength(1);
    expect(primaryHeadings[0]).toBe('# Universal page heading');
    expect(result.markdown).toContain('Section that Readability may retain');
    expect(result.markdown).not.toContain('Navigation heading');
    expect(result.markdown).not.toContain('Related content heading');
    expect(result.markdown).not.toContain('Example site\n\n');
  });

  it('uses the Readability title heuristic as an H1 fallback when no usable H1 exists', () => {
    document.head.innerHTML = `
      <title>Long page title for readers | Example site</title>
    `;
    document.body.innerHTML = `
      <main>
        <article>
          <p>${'A page without a heading can still contain meaningful readable content. '.repeat(12)}</p>
          <p>Another paragraph keeps this fixture representative of a real page.</p>
        </article>
      </main>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toMatch(/^# Long page title for readers\n/u);
    expect(result.markdown.match(/^# /gmu)).toHaveLength(1);
  });

  it('selects a content H1 over an unrelated H1 elsewhere on the page', () => {
    document.head.innerHTML = '<title>Product story | Example site</title>';
    document.body.innerHTML = `
      <header><h1>Example site</h1></header>
      <main>
        <article>
          <h1>Product story</h1>
          <p>${'The primary story contains enough text to make its content boundary unambiguous. '.repeat(10)}</p>
        </article>
      </main>
      <section class="related-products">
        <h1>Product story recommendations</h1>
        <p>Short related card.</p>
      </section>
    `;

    const result = processCurrentPage();

    expect(result.markdown).toMatch(/^# Product story\n/u);
    expect(result.markdown).not.toContain('Product story recommendations');
    expect(result.markdown.match(/^# /gmu)).toHaveLength(1);
  });

  it('exports only the current selection, keeps inline structure, and does not add the page H1', () => {
    document.head.innerHTML = '<title>Selection page</title>';
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Full page heading</h1>
          <p id="selected">Selected <strong>bold</strong> text with <a href="/selected">a link</a>.</p>
          <p id="not-selected">This paragraph must not be exported.</p>
        </article>
      </main>
    `;
    const selected = document.querySelector('#selected');
    if (!selected) throw new Error('Selection fixture is incomplete.');
    const range = document.createRange();
    range.selectNodeContents(selected);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    const before = document.documentElement.outerHTML;
    expect(getSelectionState().hasSelection).toBe(true);
    const result = processCurrentSelection();

    expect(result.mode).toBe('selection');
    expect(result.markdown).toContain('Selected **bold** text');
    expect(result.markdown).toContain(
      `[a link](${new URL('/selected', document.location.href).href})`,
    );
    expect(result.markdown).not.toContain('Full page heading');
    expect(result.markdown).not.toContain('This paragraph must not be exported');
    expect(document.documentElement.outerHTML).toBe(before);

    selection?.removeAllRanges();
  });

  it('rejects a collapsed or missing selection', () => {
    document.head.innerHTML = '<title>No selection</title>';
    document.body.innerHTML = '<p>Page text.</p>';
    window.getSelection()?.removeAllRanges();

    expect(getSelectionState()).toEqual({ hasSelection: false, textLength: 0 });
    expect(() => processCurrentSelection()).toThrow('NO_SELECTION');
  });
});
