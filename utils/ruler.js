'use strict';

// Panel ve düzenleyicide ortak cetvel: çıktı pikselini gösterir, ana çizgileri matın üstünde devam eder.
const ruler = (() => {
  const WIDTH = 46;
  const COLORS = { line: 'rgba(255, 255, 255, .13)', tick: '#8fb9ab', label: '#c9e0d8', end: '#ffd84a' };
  const format = value => Math.round(value).toLocaleString('tr-TR');

  // Etiketlerin birbirine değmediği en küçük yuvarlak aralık.
  function getStep(pixelScale, minimum = 38) {
    for (let base = 1; ; base *= 10) {
      for (const factor of [1, 2, 5]) if (base * factor * pixelScale >= minimum) return base * factor;
    }
  }

  // origin: 0. pikselin sahnedeki y değeri. pixelScale: çıktı pikseli başına sahne pikseli.
  function draw(context, { origin, pixelScale, step = getStep(pixelScale), total, width, height, ratio }) {
    const snap = value => Math.round(value * ratio) / ratio;
    const end = origin + total * pixelScale;
    context.save();
    context.font = "400 11px 'National Park', sans-serif";
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    const minor = step / 5;
    const first = Math.max(0, Math.floor((-20 - origin) / pixelScale / minor));
    for (let index = first; index * minor <= total; index++) {
      const y = snap(origin + index * minor * pixelScale);
      if (y > height + 20) break;
      const isMajor = index % 5 === 0;
      if (isMajor) {
        context.fillStyle = COLORS.line;
        context.fillRect(WIDTH, y, width - WIDTH, 1 / ratio);
      }
      context.fillStyle = COLORS.tick;
      context.fillRect(WIDTH - (isMajor ? 5 : 3), y, isMajor ? 5 : 3, 1 / ratio);
      // Son değer görüntünün bitişine yazılır; ona çok yakın etiketler atlanır.
      if (isMajor && Math.abs(end - y) > 13 && y < height - 7) {
        context.fillStyle = COLORS.label;
        context.fillText(format(index * minor), WIDTH - 8, y);
      }
    }
    if (end < height - 4) {
      context.fillStyle = COLORS.end;
      context.fillRect(WIDTH - 5, snap(end), 5, 1);
      context.fillText(format(total), WIDTH - 8, end);
    }
    context.restore();
  }

  return { WIDTH, getStep, draw };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ruler;
