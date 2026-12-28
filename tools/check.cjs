const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const bundledPdf = fs.readFileSync(path.join(root, 'lib/jspdf.umd.min.js'));
const installedPdf = fs.readFileSync(path.join(root, 'node_modules/jspdf/dist/jspdf.umd.min.js'));
const hash = buffer => createHash('sha256').update(buffer).digest('hex');
if (hash(bundledPdf) !== hash(installedPdf)) throw new Error('Bundled jsPDF is stale. Run npm run vendor.');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json')));
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json')));
if (manifest.version !== packageJson.version) throw new Error('Package and manifest versions differ');
const runtimeFiles = ['background/service_worker.js', 'content/content.js', 'popup/stage.js', 'popup/popup.js', 'offscreen/offscreen.js', 'utils/capture-store.js', 'utils/ruler.js', 'editor/drawing.js', 'editor/editor.js'];
for (const file of runtimeFiles) execFileSync(process.execPath, ['--check', path.join(root, file)]);
const htmlFiles = [manifest.action.default_popup, 'offscreen/offscreen.html', 'editor/editor.html'];
const referenced = ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'lib/JSZip-LICENSE.txt', 'lib/pako-LICENSE.txt', 'fonts/MANROPE-OFL.txt', 'icons/PHOSPHOR-LICENSE.txt', manifest.background.service_worker, ...Object.values(manifest.icons), 'content/content.js', 'fonts/national-park-regular.ttf', 'fonts/national-park-bold.ttf', 'fonts/OFL.txt'];
for (const file of htmlFiles) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  for (const [, asset] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (/^https?:/.test(asset)) throw new Error(`Remote asset in ${file}: ${asset}`);
    referenced.push(path.join(path.dirname(file), asset.split('?')[0]));
  }
}
for (const file of referenced) if (!fs.existsSync(path.join(root, file))) throw new Error(`Missing asset: ${file}`);
const messages = JSON.parse(fs.readFileSync(path.join(root, '_locales', manifest.default_locale, 'messages.json')));
const popup = fs.readFileSync(path.join(root, manifest.action.default_popup), 'utf8');
const manifestKeys = [...JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g)].map(([, key]) => key);
for (const key of manifestKeys) if (!messages[key]) throw new Error(`Missing translation: ${key}`);
// PNG genişliği ve yüksekliği dosyanın 16. baytından başlar.
for (const [size, file] of Object.entries(manifest.icons)) {
  const header = fs.readFileSync(path.join(root, file));
  if (header.readUInt32BE(16) !== Number(size) || header.readUInt32BE(20) !== Number(size)) throw new Error(`Icon size mismatch: ${file}`);
}
for (const [, key] of popup.matchAll(/data-i18n="([^"]+)"/g)) if (!messages[key]) throw new Error(`Missing translation: ${key}`);
console.log(`Checked ${runtimeFiles.length} scripts, ${htmlFiles.length} pages, ${referenced.length} asset references and locale keys.`);
