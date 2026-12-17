const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
fs.copyFileSync(path.join(root, 'node_modules/jspdf/dist/jspdf.umd.min.js'), path.join(root, 'lib/jspdf.umd.min.js'));
console.log('Bundled jsPDF synchronized with the installed package.');
