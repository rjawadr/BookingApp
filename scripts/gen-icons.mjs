import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

function makeIconPng(size, maskable = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const scale = maskable ? size * 0.34 : size * 0.44;

  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const idx = row + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;

      const cornerR = maskable ? 0 : size * 0.225;
      const inRect =
        maskable ||
        (Math.abs(dx) <= cx - cornerR ||
          Math.abs(dy) <= cy - cornerR ||
          Math.hypot(Math.abs(dx) - (cx - cornerR), Math.abs(dy) - (cy - cornerR)) <= cornerR);

      if (!inRect) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Subtle vertical emerald gradient (#1E8A22 -> #125C16)
      const t = y / size;
      const rBg = Math.round(30 - t * 12);
      const gBg = Math.round(138 - t * 46);
      const bBg = Math.round(34 - t * 12);

      // Crisp geometric "IB" / instant-bolt monogram in center
      const nx = dx / scale;
      const ny = dy / scale;
      const inPillar = nx >= -0.52 && nx <= -0.26 && ny >= -0.52 && ny <= 0.52;
      const inTopLoop =
        nx >= -0.08 && nx <= 0.46 && ny >= -0.52 && ny <= -0.02 && (ny <= -0.3 || ny >= -0.22 || nx >= 0.22 || nx <= 0.14);
      const inBotLoop =
        nx >= -0.08 && nx <= 0.52 && ny >= -0.02 && ny <= 0.52 && (ny <= 0.18 || ny >= 0.3 || nx >= 0.28 || nx <= 0.14);
      const isWhite = inPillar || inTopLoop || inBotLoop;

      raw[idx] = isWhite ? 255 : rBg;
      raw[idx + 1] = isWhite ? 255 : gBg;
      raw[idx + 2] = isWhite ? 255 : bBg;
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = join(process.cwd(), 'public', 'icons');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '192.png'), makeIconPng(192));
writeFileSync(join(outDir, '512.png'), makeIconPng(512));
writeFileSync(join(outDir, 'maskable-512.png'), makeIconPng(512, true));
writeFileSync(join(outDir, 'badge.png'), makeIconPng(96));
console.log('Generated InstaBook PWA icons in public/icons/');
