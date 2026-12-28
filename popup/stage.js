'use strict';

// Kesim matı: açık sayfanın gerçek görüntüsünü, çıktıya girecek bölümü ve yakalama ilerlemesini çizer.
// Sayfa koordinatları CSS pikselidir; cetvel çıktı pikselini (CSS × ölçek) gösterir.
const stageMath = (() => {
  const PADDING = 20;
  const MIN_SHEET_WIDTH = 76;

  // Kamera: sayfanın (0, 0) noktasının sahnedeki yeri ve ölçeği.
  function getCamera(mode, page, size) {
    const room = { width: size.width - ruler.WIDTH - PADDING, height: size.height - PADDING * 2 };
    const isWhole = mode === 'full';
    const target = isWhole ? { top: 0, height: page.height } : { top: page.scrollY, height: page.viewportHeight };
    const fit = Math.min(room.width / page.width, room.height / target.height);
    const scale = isWhole ? Math.max(fit, MIN_SHEET_WIDTH / page.width) : fit;
    const x = ruler.WIDTH + (room.width - page.width * scale) / 2;
    const overflow = target.height * scale - room.height;
    let y = PADDING - target.top * scale;
    if (overflow <= 0) {
      // Üstte sayfanın devamı varsa göster; sayfanın başındaysa kağıt matın üst kenarına hizalanır.
      if (!isWhole) y += Math.min(-overflow / 2, target.top * scale);
    } else {
      // Sığmayan sayfada odak (bakılan veya yakalanan ekran) görünür kalır.
      const focus = (page.focusY ?? page.scrollY) + page.viewportHeight / 2;
      y = Math.min(PADDING, Math.max(PADDING - overflow, PADDING + room.height / 2 - focus * scale));
    }
    return { x, y, scale };
  }

  function getSelection(mode, page) {
    if (mode === 'full') return { x: 0, y: 0, width: page.width, height: page.height };
    if (mode === 'visible') return { x: 0, y: page.scrollY, width: page.width, height: page.viewportHeight };
    return {
      x: page.width * 0.16,
      y: page.scrollY + page.viewportHeight * 0.2,
      width: page.width * 0.62,
      height: page.viewportHeight * 0.56
    };
  }

  return { PADDING, getCamera, getSelection };
})();

function createStage(canvas, { reducedMotion = false } = {}) {
  const COLORS = { mat: '#14594a', paper: '#f7faf8', ink: '#0c211b', mark: '#ffd84a' };
  const context = canvas.getContext('2d');
  const size = { width: canvas.clientWidth, height: canvas.clientHeight };
  const springs = {};
  const reveals = new Map();
  let page = null;
  let images = [];
  let mode = 'full';
  let frameId = 0;
  let lastTime = 0;
  let isDone = false;

  // Kesilebilir yaylar: hedef değişince hızını koruyarak yeni yere yönelir.
  function setSpring(name, target, { from, instant = false } = {}) {
    const spring = springs[name] ||= { value: target, velocity: 0, target };
    if (from !== undefined) { spring.value = from; spring.velocity = 0; }
    spring.target = target;
    if (instant || reducedMotion) { spring.value = target; spring.velocity = 0; }
  }

  const get = name => springs[name]?.value ?? 0;

  function stepSprings(seconds) {
    let isMoving = false;
    for (const [name, spring] of Object.entries(springs)) {
      const precision = name === 'scale' ? 0.00002 : 0.02;
      for (let remaining = seconds; remaining > 0; remaining -= 0.004) {
        const step = Math.min(0.004, remaining);
        spring.velocity += ((spring.target - spring.value) * 380 - spring.velocity * 34) * step;
        spring.value += spring.velocity * step;
      }
      if (Math.abs(spring.target - spring.value) < precision && Math.abs(spring.velocity) < precision * 40) {
        spring.value = spring.target;
        spring.velocity = 0;
      } else {
        isMoving = true;
      }
    }
    return isMoving;
  }

  function requestFrame() {
    if (!frameId) frameId = requestAnimationFrame(tick);
  }

  function tick(time) {
    frameId = 0;
    const seconds = lastTime ? Math.min(0.05, (time - lastTime) / 1000) : 1 / 60;
    let isMoving = stepSprings(seconds);
    for (const [image, start] of reveals) {
      const progress = Math.min(1, (time - start) / 360);
      image.reveal = 1 - (1 - progress) ** 4;
      if (progress === 1) reveals.delete(image); else isMoving = true;
    }
    draw();
    lastTime = isMoving ? time : 0;
    if (isMoving) requestFrame();
  }

  function aim(options) {
    if (!page) return;
    const camera = stageMath.getCamera(mode, page, size);
    const selection = stageMath.getSelection(mode, page);
    setSpring('scale', camera.scale, options);
    setSpring('x', camera.x, options);
    setSpring('y', camera.y, options);
    for (const [key, value] of Object.entries(selection)) setSpring(`selection-${key}`, value, options);
    setSpring('lasso', mode === 'freeform' ? 1 : 0, mode === 'freeform' ? { ...options, from: options?.instant ? 1 : 0 } : { instant: true });
    setSpring('shade', isDone ? 0 : 1, options);
    requestFrame();
  }

  // ========== ÇİZİM ==========
  function traceLasso(progress) {
    const { x, y, width, height } = stageMath.getSelection('freeform', page);
    const steps = 72;
    context.beginPath();
    for (let index = 0; index <= steps * Math.min(1, progress); index++) {
      const angle = (index / steps) * Math.PI * 2 - 2.2;
      const wobble = 1 + 0.09 * Math.sin(angle * 3 + 0.6) + 0.05 * Math.cos(angle * 5);
      context.lineTo(x + width / 2 + (width / 2) * wobble * Math.cos(angle), y + height / 2 + (height / 2) * wobble * Math.sin(angle));
    }
    if (progress > 0.98) context.closePath();
  }

  function drawRuler(camera, ratio) {
    ruler.draw(context, {
      origin: camera.y,
      pixelScale: camera.scale / page.dpr,
      // Kamera hareket ederken etiket aralığı titremesin diye varılacak ölçeğe göre seçilir.
      step: ruler.getStep(stageMath.getCamera(mode, page, size).scale / page.dpr),
      total: Math.round(page.height * page.dpr),
      width: size.width,
      height: size.height,
      ratio
    });
  }

  function drawSelection(camera) {
    const selection = Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, get(`selection-${key}`)]));
    const lasso = get('lasso');
    const trace = () => {
      if (mode === 'freeform') return traceLasso(lasso);
      context.beginPath();
      context.rect(selection.x, selection.y, Math.max(0, selection.width), Math.max(0, selection.height));
    };
    const shade = Math.min(1, get('shade')) * Math.max(0, Math.min(1, get('arrival')));
    if (shade <= 0.01) return;

    // Çıktıya girmeyecek bölüm matın rengine doğru söner.
    context.save();
    trace();
    context.rect(0, 0, page.width, page.height);
    context.globalAlpha = 0.66 * shade * (mode === 'freeform' ? Math.min(1, lasso) : 1);
    context.fillStyle = COLORS.mat;
    context.fill('evenodd');
    context.restore();

    context.save();
    context.globalAlpha = shade;
    context.lineJoin = 'round';
    trace();
    // Koyu alt çizgi, sarı çerçeveyi beyaz sayfalarda da görünür tutar.
    for (const [color, width] of [[COLORS.ink, 4.5], [COLORS.mark, 2.5]]) {
      context.strokeStyle = color;
      context.lineWidth = width / camera.scale;
      context.stroke();
    }
    context.restore();
  }

  function draw() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(size.width * ratio);
    const height = Math.round(size.height * ratio);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    if (!page) return;

    const arrival = get('arrival');
    const lift = get('lift');
    const camera = { x: get('x'), y: get('y') + (1 - arrival) * 14, scale: get('scale') };
    context.globalAlpha = Math.max(0, Math.min(1, arrival));
    drawRuler(camera, ratio);

    context.save();
    context.translate(camera.x, camera.y);
    context.scale(camera.scale, camera.scale);
    context.save();
    context.shadowColor = 'rgba(4, 28, 22, .5)';
    context.shadowBlur = (10 + lift * 12) * ratio;
    context.shadowOffsetY = (3 + lift * 7) * ratio;
    context.fillStyle = COLORS.paper;
    context.fillRect(0, 0, page.width, page.height);
    context.restore();
    context.beginPath();
    context.rect(0, 0, page.width, page.height);
    context.clip();
    context.imageSmoothingQuality = 'high';
    for (const image of images) {
      const { bitmap, top, height: imageHeight, reveal } = image;
      if (reveal <= 0) continue;
      context.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height * reveal, 0, top, page.width, imageHeight * reveal);
    }
    context.restore();

    context.save();
    context.translate(camera.x, camera.y);
    context.scale(camera.scale, camera.scale);
    drawSelection(camera);
    context.restore();
    context.globalAlpha = 1;
  }

  return {
    // Sayfanın ölçüsü ve o an ekranda görünen bölümü.
    setPage(next, bitmap) {
      const isFirst = !page;
      page = { ...next };
      isDone = false;
      for (const old of images) old.bitmap?.close?.();
      images = bitmap ? [{ bitmap, top: page.scrollY, height: page.viewportHeight, reveal: 1 }] : [];
      setSpring('arrival', 1, isFirst ? { from: 0 } : {});
      setSpring('lift', 0, { instant: true });
      aim({ instant: true });
    },
    setMode(next, { instant = false } = {}) {
      if (next === mode && !isDone) return;
      const previous = mode;
      mode = next;
      isDone = false;
      aim({ instant });
      // Dikdörtgen, kullanıcının yapacağı hareketi gösterir: köşeden köşeye çekilir.
      if (page && next === 'rectangle' && previous !== next && !instant) {
        const { x, y, width, height } = stageMath.getSelection(next, page);
        setSpring('selection-x', x, { from: x });
        setSpring('selection-y', y, { from: y });
        setSpring('selection-width', width, { from: 0 });
        setSpring('selection-height', height, { from: 0 });
      }
    },
    // Yakalanan kare şeride yukarıdan aşağıya işlenir.
    addFrame({ bitmap, top, height, pageWidth, pageHeight, dpr }) {
      const isNewPage = !page || Math.abs(page.width - pageWidth) > 1;
      page = { ...(isNewPage ? { scrollY: 0 } : page), width: pageWidth, height: pageHeight, viewportHeight: height, dpr, focusY: top };
      if (isNewPage) { for (const old of images) old.bitmap?.close?.(); images = []; }
      if (images.length >= 51) { const old = images.shift(); old.bitmap?.close?.(); }
      const image = { bitmap, top, height, reveal: reducedMotion ? 1 : 0 };
      images.push(image);
      if (!reducedMotion) reveals.set(image, performance.now());
      mode = 'full';
      isDone = false;
      setSpring('arrival', 1);
      aim(springs.scale ? {} : { instant: true });
    },
    // Kesim biter: çerçeve kalkar, tamamlanan şerit matın üstünden hafifçe yükselir.
    finish() {
      if (!page) return;
      isDone = true;
      setSpring('lift', 1);
      aim();
    },
    get mode() { return mode; }
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { stageMath, createStage };
