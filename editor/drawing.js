'use strict';

// Düzenleyicinin çizim işlemleri. Tüm koordinatlar kaynak görüntünün pikselleridir;
// ekrandaki önizleme ve dışa aktarma aynı işlevleri kullanır.
const drawing = (() => {
  const TEXT_LINE_HEIGHT = 1.25;
  const FONT_FAMILY = "'National Park', 'Segoe UI', sans-serif";
  const mosaics = new WeakMap();

  function rectFromPoints(a, b) {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(a.x - b.x),
      height: Math.abs(a.y - b.y)
    };
  }

  function clampPoint(point, bounds) {
    return {
      x: Math.min(bounds.x + bounds.width, Math.max(bounds.x, point.x)),
      y: Math.min(bounds.y + bounds.height, Math.max(bounds.y, point.y))
    };
  }

  // Kırpma sınırları tam piksele oturur ve görüntünün dışına taşmaz.
  function snapRect(rect, bounds) {
    const x = Math.max(bounds.x, Math.floor(rect.x));
    const y = Math.max(bounds.y, Math.floor(rect.y));
    return {
      x,
      y,
      width: Math.max(1, Math.min(bounds.x + bounds.width, Math.ceil(rect.x + rect.width)) - x),
      height: Math.max(1, Math.min(bounds.y + bounds.height, Math.ceil(rect.y + rect.height)) - y)
    };
  }

  function getArrowHead(from, to, width) {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const size = Math.min(length, width * 4.5);
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const corner = offset => ({ x: to.x - size * Math.cos(angle + offset), y: to.y - size * Math.sin(angle + offset) });
    return {
      left: corner(Math.PI / 7),
      right: corner(-Math.PI / 7),
      // Gövde ucun içinde biter; kalın çizgi sivri ucu körleştirmez.
      neck: { x: to.x - size * 0.7 * Math.cos(angle), y: to.y - size * 0.7 * Math.sin(angle) }
    };
  }

  function createMosaic(operation, image) {
    const { rect, block } = operation;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rect.width / block));
    canvas.height = Math.max(1, Math.round(rect.height / block));
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  const renderers = {
    arrow(context, { from, to, color, width }) {
      const head = getArrowHead(from, to, width);
      context.strokeStyle = context.fillStyle = color;
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(head.neck.x, head.neck.y);
      context.stroke();
      context.beginPath();
      context.moveTo(to.x, to.y);
      context.lineTo(head.left.x, head.left.y);
      context.lineTo(head.right.x, head.right.y);
      context.closePath();
      context.fill();
    },
    frame(context, { rect, color, width }) {
      context.strokeStyle = color;
      context.lineWidth = width;
      context.strokeRect(rect.x, rect.y, rect.width, rect.height);
    },
    pen(context, { points, color, width }) {
      context.strokeStyle = color;
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(points[0].x, points[0].y);
      // Tek noktalık tıklama da görünür bir iz bırakır.
      if (points.length === 1) context.lineTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length; index++) context.lineTo(points[index].x, points[index].y);
      context.stroke();
    },
    highlight(context, { rect, color }) {
      // Düz karışım hem açık hem koyu sayfalarda görünür kalır.
      context.globalAlpha = 0.4;
      context.fillStyle = color;
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
    },
    fill(context, { rect, color }) {
      context.fillStyle = color;
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
    },
    mosaic(context, operation, image) {
      if (!mosaics.has(operation)) mosaics.set(operation, createMosaic(operation, image));
      const { rect } = operation;
      context.imageSmoothingEnabled = false;
      context.drawImage(mosaics.get(operation), rect.x, rect.y, rect.width, rect.height);
    },
    text(context, { x, y, text, color, size }) {
      context.fillStyle = color;
      context.font = `700 ${size}px ${FONT_FAMILY}`;
      context.textBaseline = 'middle';
      text.split('\n').forEach((line, index) => context.fillText(line, x, y + size * TEXT_LINE_HEIGHT * (index + 0.5)));
    }
  };

  function render(context, operation, image) {
    context.save();
    context.lineCap = context.lineJoin = 'round';
    renderers[operation.type](context, operation, image);
    context.restore();
  }

  // Sürükleme bitince görünür bir iz bırakmayacak kadar küçük işlemleri eler.
  function isMeaningful(operation, minimum) {
    if (operation.type === 'pen') return true;
    if (operation.type === 'text') return operation.text.trim() !== '';
    if (operation.type === 'arrow') return Math.hypot(operation.to.x - operation.from.x, operation.to.y - operation.from.y) >= minimum;
    return operation.rect.width >= minimum && operation.rect.height >= minimum;
  }

  return { FONT_FAMILY, TEXT_LINE_HEIGHT, rectFromPoints, clampPoint, snapRect, getArrowHead, isMeaningful, render };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = drawing;
