import { zipSync } from 'fflate';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = new URL('.', import.meta.url).pathname;
const resolve = (relativePath) => path.join(root, relativePath);
const artifactsDir = resolve('artifacts');

const targets = [
  { name: 'chrome', dir: resolve('dist') },
  { name: 'firefox', dir: resolve('dist-firefox') },
];

async function readTree(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = {};
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    const archivePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      Object.assign(files, await readTree(entryPath, archivePath));
    } else {
      files[archivePath] = new Uint8Array(await readFile(entryPath));
    }
  }
  return files;
}

const { version } = JSON.parse(await readFile(resolve('package.json'), 'utf8'));
for (const target of targets) {
  const manifest = JSON.parse(await readFile(path.join(target.dir, 'manifest.json'), 'utf8'));
  if (manifest.version !== version) {
    throw new Error(`${target.name}: manifest version ${manifest.version} does not match package.json ${version}.`);
  }
  for (const required of ['LICENSE', 'THIRD_PARTY_LICENSES.md']) {
    if (!Object.keys(await readTree(target.dir)).includes(required)) {
      throw new Error(`${target.name}: missing ${required}.`);
    }
  }
}

const tag = process.env.GITHUB_REF_NAME ?? '';
if (tag.startsWith('v') && tag.slice(1) !== version) {
  throw new Error(`Tag ${tag} does not match version ${version} in package.json.`);
}

await rm(artifactsDir, { recursive: true, force: true });
await mkdir(artifactsDir, { recursive: true });

for (const target of targets) {
  const archive = zipSync(await readTree(target.dir), { level: 9 });
  const outfile = path.join(artifactsDir, `page-to-markdown-${target.name}-${version}.zip`);
  await writeFile(outfile, archive);
  console.log(`Packed ${path.relative(root, outfile)} (${(archive.length / 1024).toFixed(1)} KiB)`);
}
