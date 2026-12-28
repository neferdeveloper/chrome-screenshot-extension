const { validRecord, evictions } = require('./capture-store');
const now = 200_000_000;
const make = (n, age = 0) => ({ id: '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  name: 'screenshot_example.com', blob: new Blob(['x'], { type: 'image/png' }), createdAt: now - age });

test('capture store validates local record format and rejects expired records', () => {
  expect(validRecord(make(1), now)).toBe(true);
  expect(validRecord(make(1, 86400000), now)).toBe(false);
  expect(validRecord({ ...make(1), name: '../out' }, now)).toBe(false);
  expect(validRecord({ ...make(1), blob: new Blob(['data'], { type: 'text/html' }) }, now)).toBe(false);
});

test('capture store keeps at most 24 recent records including one new record', () => {
  const records = Array.from({ length: 30 }, (_, n) => make(n, n));
  expect(evictions(records, 1, now)).toEqual(records.slice(23).map(record => record.id));
});
