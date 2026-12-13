import { writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const outputDir = new URL('../public/', import.meta.url);
const colors = {
  background: [9, 11, 18],
  accent: [200, 243, 106],
};

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function makeIcon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const scale = size / 64;
  const angle = -8 * Math.PI / 180;
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const rects = [
    { x: 15, y: 15, w: 15, h: 15, alpha: 1 },
    { x: 34, y: 15, w: 15, h: 15, alpha: 0.65 },
    { x: 15, y: 34, w: 15, h: 15, alpha: 0.8 },
    { x: 34, y: 34, w: 15, h: 15, alpha: 1 },
  ];
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5) / scale - 32;
      const dy = (y + 0.5) / scale - 32;
      const localX = cos * dx - sin * dy + 32;
      const localY = sin * dx + cos * dy + 32;
      let color = [...colors.background, 255];
      for (const rect of rects) {
        const innerX = Math.max(rect.x + 5 - localX, 0, localX - (rect.x + rect.w - 5));
        const innerY = Math.max(rect.y + 5 - localY, 0, localY - (rect.y + rect.h - 5));
        const inside = localX >= rect.x && localX <= rect.x + rect.w && localY >= rect.y && localY <= rect.y + rect.h && innerX ** 2 + innerY ** 2 <= 25;
        if (inside) color = [...colors.accent, Math.round(rect.alpha * 255)];
      }
      const offset = row + 1 + x * 4;
      raw[offset] = color[0];
      raw[offset + 1] = color[1];
      raw[offset + 2] = color[2];
      raw[offset + 3] = color[3];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [180, 192, 512]) {
  const fileName = size === 180 ? 'apple-touch-icon.png' : `icon-${size}.png`;
  await writeFile(new URL(fileName, outputDir), makeIcon(size));
}
