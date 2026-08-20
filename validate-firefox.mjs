import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = new URL('.', import.meta.url).pathname;
const dist = path.join(root, 'dist-firefox');
const readJson = async (file) => JSON.parse(await readFile(path.join(dist, file), 'utf8'));

async function exists(file) {
  try {
    await access(path.join(dist, file));
    return true;
  } catch {
    return false;
  }
}

const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = await readJson('manifest.json');

if (manifest.manifest_version !== 3) throw new Error('Firefox manifest must use MV3.');
if (manifest.version !== packageJson.version) {
  throw new Error(`Firefox artifact version ${manifest.version} does not match package.json ${packageJson.version}.`);
}
if (manifest.default_locale !== 'en') throw new Error('Firefox artifact must declare default_locale=en.');
if (manifest.background?.scripts?.join(',') !== 'background.js') {
  throw new Error('Firefox artifact must use background.js as an event background script.');
}
if (manifest.background?.service_worker || manifest.permissions?.includes('offscreen')) {
  throw new Error('Firefox artifact contains Chromium-only background/offscreen configuration.');
}

for (const required of [
  'manifest.json',
  'popup.html',
  'popup.css',
  'popup.js',
  'processor.js',
  'background.js',
  'LICENSE',
  'THIRD_PARTY_LICENSES.md',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon128.png',
  '_locales/en/messages.json',
  '_locales/ru/messages.json',
]) {
  if (!await exists(required)) throw new Error(`Missing Firefox artifact file: ${required}`);
}

for (const forbidden of ['offscreen.js', 'offscreen.html']) {
  if (await exists(forbidden)) throw new Error(`Chromium-only file present in Firefox artifact: ${forbidden}`);
}

const [background, popup] = await Promise.all([
  readFile(path.join(dist, 'background.js'), 'utf8'),
  readFile(path.join(dist, 'popup.js'), 'utf8'),
]);
for (const [label, source] of [['background.js', background], ['popup.js', popup]]) {
  if (/chrome\.offscreen|offscreen\.html|offscreen-ready|create-zip-blob/iu.test(source)) {
    throw new Error(`Chromium-only offscreen API leaked into Firefox ${label}.`);
  }
}
if (!background.includes('createZipBlobUrl') && !background.includes('application/zip')) {
  throw new Error('Firefox background bundle does not contain its Blob/ZIP download path.');
}

const [en, ru] = await Promise.all([
  readJson('_locales/en/messages.json'),
  readJson('_locales/ru/messages.json'),
]);
const enKeys = Object.keys(en).sort();
const ruKeys = Object.keys(ru).sort();
if (JSON.stringify(enKeys) !== JSON.stringify(ruKeys)) {
  throw new Error('Firefox locale key sets differ between en and ru.');
}

console.log(`Firefox artifact valid: ${enKeys.length} locale keys, version ${manifest.version}.`);
