const { previewFile } = require('./preview.cjs');
test('preview only serves explicitly approved UI assets', () => {
  expect(previewFile('/')).toMatch(/popup[\\/]popup.html$/);
  expect(previewFile('/popup/popup.js')).toMatch(/popup[\\/]popup.js$/);
  for (const pathname of ['/.git/config', '/.env', '/README.md', '/popup/../.git/config',
      '/%2egit/config', '/tools/preview.cjs', '/background/service_worker.js']) {
    expect(previewFile(pathname)).toBeNull();
  }
});
