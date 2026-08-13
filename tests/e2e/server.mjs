import { createServer } from 'node:http';

const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (_request.url === '/recipe') {
    const instruction =
      'Detailed instruction text with useful context and sequential steps. '.repeat(
        8,
      );
    response.end(`<!doctype html>
      <html><head><title>E2E recipe</title></head><body>
        <nav>E2E navigation</nav>
        <main><div class="page-shell"><div class="content-column">
          <h1>Recipe page</h1>
          <div class="intro"><p>Recipe introduction with context.</p></div>
          <div class="ingredients"><h2>Ingredients</h2><ul>
            <li>Ingredient one</li><li>Ingredient two</li><li>Ingredient three</li>
          </ul></div>
          <div class="products"><h2>Products</h2>
            <p><a href="/product-a">Product A</a> — 10</p>
            <p><a href="/product-b">Product B</a> — 20</p>
          </div>
          <div class="instructions"><h2>Instructions</h2>
            ${Array.from(
              { length: 6 },
              (_, index) => `<p><strong>Step ${index + 1}</strong>. ${instruction}</p>`,
            ).join('')}
          </div>
        </div></div></main>
        <aside>E2E sidebar</aside><footer>E2E footer</footer>
      </body></html>`);
    return;
  }

  if (_request.url === '/boundaries') {
    response.end(`<!doctype html>
      <html><head><title>E2E boundaries</title></head><body>
        <main>
          <article><h1>Primary story</h1>
            <p>${'Primary story body. '.repeat(100)}</p>
          </article>
          <section><h2>Extra reading</h2>
            <p><a href="/other">Unrelated story</a> with a short teaser.</p>
          </section>
          <section><h2>Reader discussion</h2>
            <p>${'A comment that is not part of the story. '.repeat(30)}</p>
          </section>
        </main>
      </body></html>`);
    return;
  }

  if (_request.url === '/h1') {
    response.end(`<!doctype html>
      <html><head><title>Universal E2E heading | Example site</title></head><body>
        <header><h1>E2E site chrome</h1></header>
        <nav>E2E navigation</nav>
        <main>
          <div class="heading"><h1>Universal E2E heading</h1></div>
          <article>
            <h2>Readability may keep this section</h2>
            <p>${'This is substantial primary content that represents the page for the H1 regression test. '.repeat(12)}</p>
            <p>Final primary paragraph.</p>
          </article>
        </main>
        <aside><h1>E2E related heading</h1><p>Unrelated related card.</p></aside>
      </body></html>`);
    return;
  }

  response.end(`<!doctype html>
    <html><head>
      <title>E2E article</title>
      <meta name="description" content="E2E description">
      <meta name="keywords" content="e2e, markdown">
      <link rel="canonical" href="/article">
    </head><body>
      <nav>E2E navigation</nav>
      <main><article><h1>E2E article</h1><p>Main article content</p></article></main>
      <footer>E2E footer</footer>
    </body></html>`);
});

server.listen(4173, '127.0.0.1');
