import { build, context } from 'esbuild';
import { copyFile, cp, mkdir, rm, stat } from 'node:fs/promises';

const root = new URL('.', import.meta.url);
const resolve = (path) => new URL(path, root).pathname;
const outDir = resolve('./dist');
const watch = process.argv.includes('--watch');

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

await Promise.all([
  copyFile(resolve('./src/manifest.json'), resolve('./dist/manifest.json')),
  copyFile(resolve('./src/popup.html'), resolve('./dist/popup.html')),
  copyFile(resolve('./src/popup.css'), resolve('./dist/popup.css')),
  copyFile(resolve('./src/offscreen.html'), resolve('./dist/offscreen.html')),
  cp(resolve('./src/icons'), resolve('./dist/icons'), { recursive: true }),
  copyFile(resolve('./LICENSE'), resolve('./dist/LICENSE')),
  copyFile(
    resolve('./THIRD_PARTY_LICENSES.md'),
    resolve('./dist/THIRD_PARTY_LICENSES.md'),
  ),
  cp(resolve('./src/_locales'), resolve('./dist/_locales'), { recursive: true }),
]);

const entries = [
  {
    entryPoints: [resolve('./src/popup.ts')],
    outfile: resolve('./dist/popup.js'),
    format: 'iife',
  },
  {
    entryPoints: [resolve('./src/processor-entry.ts')],
    outfile: resolve('./dist/processor.js'),
    format: 'iife',
  },
  {
    entryPoints: [resolve('./src/background.ts')],
    outfile: resolve('./dist/background.js'),
    format: 'iife',
  },
  {
    entryPoints: [resolve('./src/offscreen.ts')],
    outfile: resolve('./dist/offscreen.js'),
    format: 'iife',
  },
];

const common = {
  bundle: true,
  target: ['chrome110'],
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
  console.log('Watching source files. Press Ctrl+C to stop.');
} else {
  await Promise.all(entries.map((entry) => build({ ...common, ...entry })));
  const processorSize = (await stat(resolve('./dist/processor.js'))).size;
  const maxProcessorSize = 100 * 1024;
  if (processorSize > maxProcessorSize) {
    throw new Error(
      `processor.js is ${processorSize} bytes; the ${maxProcessorSize}-byte bundle budget was exceeded.`,
    );
  }
  console.log(`Built dist/ (processor.js: ${(processorSize / 1024).toFixed(1)} KiB)`);
}
