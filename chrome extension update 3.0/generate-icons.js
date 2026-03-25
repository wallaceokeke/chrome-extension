// Run this script with Node.js to generate PNG icons
// node generate-icons.js

const fs = require('fs');
const { createCanvas } = require('canvas');

function generateIcon(size, filename) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');

  // Navy background with rounded corners
  const radius = size * 0.22;
  ctx.beginPath();
  ctx.roundRect(0, 0, size, size, radius);
  ctx.fillStyle = '#131E2E';
  ctx.fill();

  // Shield shape
  const cx = size / 2;
  const sy = size * 0.11;
  const sw = size * 0.60;
  const sh = size * 0.78;

  ctx.beginPath();
  ctx.moveTo(cx, sy);
  ctx.lineTo(cx + sw / 2, sy + sh * 0.22);
  ctx.lineTo(cx + sw / 2, sy + sh * 0.56);
  ctx.bezierCurveTo(cx + sw / 2, sy + sh, cx, sy + sh * 1.02, cx, sy + sh);
  ctx.bezierCurveTo(cx, sy + sh * 1.02, cx - sw / 2, sy + sh, cx - sw / 2, sy + sh * 0.56);
  ctx.lineTo(cx - sw / 2, sy + sh * 0.22);
  ctx.closePath();
  ctx.fillStyle = '#1F3048';
  ctx.fill();
  ctx.strokeStyle = '#CCCFD4';
  ctx.lineWidth = Math.max(0.5, size * 0.025);
  ctx.stroke();

  // Bar chart inside shield
  ctx.fillStyle = '#5C86A3';
  const bw = size * 0.09;
  const baseY = sy + sh * 0.91;
  const bars = [
    { x: cx - size * 0.24, h: size * 0.20 },
    { x: cx - size * 0.10, h: size * 0.32 },
    { x: cx + size * 0.04, h: size * 0.44 },
    { x: cx + size * 0.18, h: size * 0.26 }
  ];
  bars.forEach(b => {
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(b.x, baseY - b.h, bw, b.h, 1);
    } else {
      ctx.rect(b.x, baseY - b.h, bw, b.h);
    }
    ctx.fill();
  });

  // Save to file
  const buffer = canvas.toBuffer('image/png');
  fs.writeFileSync(filename, buffer);
  console.log(`Generated ${filename}`);
}

// Generate icons
generateIcon(16, 'icons/icon16.png');
generateIcon(48, 'icons/icon48.png');
generateIcon(128, 'icons/icon128.png');

console.log('All icons generated!');
