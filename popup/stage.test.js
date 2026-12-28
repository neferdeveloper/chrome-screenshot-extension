global.ruler = require('../utils/ruler');
const { stageMath, createStage } = require('./stage');
const size = { width: 252, height: 456 };
const page = { width: 1200, height: 6000, viewportHeight: 800, scrollY: 0, dpr: 1 };
const bottomOf = (camera, y) => camera.y + y * camera.scale;

test('full mode fits the whole page on the mat', () => {
  const camera = stageMath.getCamera('full', page, size);
  expect(camera.y).toBe(stageMath.PADDING);
  expect(bottomOf(camera, page.height)).toBeCloseTo(size.height - stageMath.PADDING);
});

test('very long pages stay readable and keep the focused screen visible', () => {
  const camera = stageMath.getCamera('full', { ...page, height: 60000, focusY: 40000 }, size);
  expect(page.width * camera.scale).toBeGreaterThanOrEqual(76);
  expect(bottomOf(camera, 40000)).toBeGreaterThan(0);
  expect(bottomOf(camera, 40800)).toBeLessThan(size.height);
});

test('screen modes show the visible part at full width', () => {
  const camera = stageMath.getCamera('visible', { ...page, scrollY: 3000 }, size);
  expect(page.width * camera.scale).toBeCloseTo(size.width - ruler.WIDTH - stageMath.PADDING);
  expect(bottomOf(camera, 3000)).toBeGreaterThanOrEqual(stageMath.PADDING);
  expect(bottomOf(camera, 3800)).toBeLessThanOrEqual(size.height - stageMath.PADDING);
});

test('area previews stay inside the visible screen', () => {
  const selection = stageMath.getSelection('rectangle', { ...page, scrollY: 500 });
  expect(selection.y).toBeGreaterThan(500);
  expect(selection.y + selection.height).toBeLessThan(1300);
});

test.each([[1, 50], [0.05, 1000], [0.045, 1000], [2, 20]])('ruler labels never collide at scale %s', (scale, step) => {
  expect(ruler.getStep(scale)).toBe(step);
  expect(step * scale).toBeGreaterThanOrEqual(38);
});

function mountStage(options) {
  const context = new Proxy({}, { get: (target, key) => (key in target ? target[key] : (target[key] = jest.fn())), set: (target, key, value) => { target[key] = value; return true; } });
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: size.width }, clientHeight: { value: size.height } });
  canvas.getContext = () => context;
  let now = 0;
  const queue = [];
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => queue.push(callback));
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  const settle = () => { let frames = 0; while (queue.length && frames < 600) { now += 16; frames++; queue.shift()(now); } return frames; };
  return { stage: createStage(canvas, options), context, settle };
}

afterEach(() => jest.restoreAllMocks());

test('motion settles on its own and stops asking for frames', () => {
  const { stage, settle } = mountStage();
  stage.setPage(page, { width: 100, height: 60 });
  expect(settle()).toBeLessThan(90);
  stage.setMode('visible');
  const frames = settle();
  expect(frames).toBeGreaterThan(5);
  expect(frames).toBeLessThan(90);
});

test('reduced motion jumps to the final state in a single frame', () => {
  const { stage, settle } = mountStage({ reducedMotion: true });
  stage.setPage(page, { width: 100, height: 60 });
  expect(settle()).toBe(1);
  stage.setMode('rectangle');
  expect(settle()).toBe(1);
});

test('captured frames are drawn at their page position', () => {
  const { stage, context, settle } = mountStage({ reducedMotion: true });
  const bitmap = { width: 400, height: 260 };
  stage.addFrame({ bitmap, top: 800, height: 800, pageWidth: 1200, pageHeight: 6000, dpr: 1 });
  settle();
  expect(context.drawImage).toHaveBeenLastCalledWith(bitmap, 0, 0, 400, 260, 0, 800, 1200, 800);
  expect(stage.mode).toBe('full');
});
