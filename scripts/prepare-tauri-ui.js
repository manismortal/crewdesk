// Reuse the Electron renderer UI in Tauri: copy panel/toolbar assets
// and inject a shim that maps window.desktop.* to Tauri invoke().
const fs = require('node:fs');
const path = require('node:path');
const src = path.join(__dirname, '..', 'src', 'renderer');
const dest = path.join(__dirname, '..', 'ui-tauri');
fs.mkdirSync(dest, { recursive: true });
for (const file of fs.readdirSync(src)) {
  fs.copyFileSync(path.join(src, file), path.join(dest, file));
}
fs.copyFileSync(path.join(__dirname, 'tauri-shim.js'), path.join(dest, 'tauri-shim.js'));
let panel = fs.readFileSync(path.join(dest, 'panel.html'), 'utf8');
panel = panel.replace('<script src="panel.js"></script>',
  '<script src="tauri-shim.js"></script>\n<script src="panel.js"></script>');
fs.writeFileSync(path.join(dest, 'panel.html'), panel);
fs.writeFileSync(path.join(dest, 'index.html'), panel);
console.log('tauri UI prepared in ui-tauri/');
