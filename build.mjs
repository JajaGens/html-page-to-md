import { build, context } from 'esbuild';
import {
  copyFile,
  cp,
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';

const root = new URL('.', import.meta.url);
const resolve = (path) => new URL(path, root).pathname;
const watch = process.argv.includes('--watch');
const targetArg = process.argv.find((arg) => arg.startsWith('--target='));
const target = targetArg ? targetArg.slice('--target='.length) : 'chrome';

if (target !== 'chrome' && target !== 'firefox') {
  throw new Error(`Unknown --target=${target}; expected "chrome" or "firefox".`);
}

const isFirefox = target === 'firefox';
const outDirName = isFirefox ? 'dist-firefox' : 'dist';
const out = (path) => resolve(`./${outDirName}/${path}`);

function toFirefoxManifest(manifest) {
  const { minimum_chrome_version: _ignored, ...rest } = manifest;
  return {
    ...rest,
    permissions: manifest.permissions.filter((permission) => permission !== 'offscreen'),
    background: { scripts: ['background.js'] },
    browser_specific_settings: {
      gecko: {
        id: 'page-to-markdown@jajagens.io',
        strict_min_version: '128.0',
        data_collection_permissions: { required: ['none'] },
      },
    },
  };
}

await rm(out(''), { recursive: true, force: true });
await mkdir(out(''), { recursive: true });

const manifest = JSON.parse(await readFile(resolve('./src/manifest.json'), 'utf8'));
await writeFile(
  out('manifest.json'),
  `${JSON.stringify(isFirefox ? toFirefoxManifest(manifest) : manifest, null, 2)}\n`,
);

await Promise.all([
  copyFile(resolve('./src/popup.html'), out('popup.html')),
  copyFile(resolve('./src/popup.css'), out('popup.css')),
  cp(resolve('./src/icons'), out('icons'), { recursive: true }),
  copyFile(resolve('./LICENSE'), out('LICENSE')),
  copyFile(resolve('./THIRD_PARTY_LICENSES.md'), out('THIRD_PARTY_LICENSES.md')),
  cp(resolve('./src/_locales'), out('_locales'), { recursive: true }),
  ...(isFirefox ? [] : [copyFile(resolve('./src/offscreen.html'), out('offscreen.html'))]),
]);

const entries = [
  {
    entryPoints: [resolve('./src/popup.ts')],
    outfile: out('popup.js'),
    format: 'iife',
  },
  {
    entryPoints: [resolve('./src/processor-entry.ts')],
    outfile: out('processor.js'),
    format: 'iife',
  },
  {
    entryPoints: [resolve('./src/background.ts')],
    outfile: out('background.js'),
    format: 'iife',
  },
  ...(isFirefox ? [] : [{
    entryPoints: [resolve('./src/offscreen.ts')],
    outfile: out('offscreen.js'),
    format: 'iife',
  }]),
];

const common = {
  bundle: true,
  define: { __BUILD_TARGET__: JSON.stringify(target) },
  target: isFirefox ? ['firefox128'] : ['chrome110'],
  platform: 'browser',
  sourcemap: false,
  minify: !watch,
  legalComments: 'none',
};

if (watch) {
  const contexts = await Promise.all(
    entries.map((entry) => context({ ...common, ...entry })),
  );
  await Promise.all(contexts.map((item) => item.watch()));
  console.log(`Watching source files for ${target}. Press Ctrl+C to stop.`);
} else {
  await Promise.all(entries.map((entry) => build({ ...common, ...entry })));
  const processorSize = (await stat(out('processor.js'))).size;
  const maxProcessorSize = 100 * 1024;
  if (processorSize > maxProcessorSize) {
    throw new Error(
      `processor.js is ${processorSize} bytes; the ${maxProcessorSize}-byte bundle budget was exceeded.`,
    );
  }
  console.log(
    `Built ${outDirName}/ for ${target} (processor.js: ${(processorSize / 1024).toFixed(1)} KiB)`,
  );
}
