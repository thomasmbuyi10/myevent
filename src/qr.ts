const VERSION = 3;
const SIZE = VERSION * 4 + 17;
const DATA_CODEWORDS = 55;
const ECC_CODEWORDS = 15;

export function makeTicketQr(value: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(value));
  if (bytes.length > 53) throw new Error('Le code du billet est trop long pour le QR.');
  const payload: number[] = [];
  appendBits(payload, 0b0100, 4);
  appendBits(payload, bytes.length, 8);
  for (const byte of bytes) appendBits(payload, byte, 8);
  appendBits(payload, 0, Math.min(4, DATA_CODEWORDS * 8 - payload.length));
  while (payload.length % 8) payload.push(0);
  const data = bitsToBytes(payload);
  for (let pad = 0; data.length < DATA_CODEWORDS; pad++) data.push(pad % 2 === 0 ? 0xec : 0x11);
  const codewords = [...data, ...reedSolomonRemainder(data, ECC_CODEWORDS)];
  const bits = codewords.flatMap((byte) => Array.from({ length: 8 }, (_, index) => (byte >>> (7 - index)) & 1));

  const modules = Array.from({ length: SIZE }, () => Array<boolean>(SIZE).fill(false));
  const functionModules = Array.from({ length: SIZE }, () => Array<boolean>(SIZE).fill(false));
  const setFunction = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) {
      modules[y][x] = dark;
      functionModules[y][x] = true;
    }
  };

  const finder = (left: number, top: number) => {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
      const distance = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      setFunction(left + dx, top + dy, dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 && distance !== 2);
    }
  };
  finder(0, 0);
  finder(SIZE - 7, 0);
  finder(0, SIZE - 7);

  for (let i = 8; i < SIZE - 8; i++) {
    setFunction(i, 6, i % 2 === 0);
    setFunction(6, i, i % 2 === 0);
  }
  for (const centerY of [6, 22]) for (const centerX of [6, 22]) {
    if (centerX === 6 && centerY === 6) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      setFunction(centerX + dx, centerY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }

  drawFormatBits(modules, functionModules);
  let bitIndex = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let offset = 0; offset < SIZE; offset++) {
      const y = (right + 1) % 4 < 2 ? SIZE - 1 - offset : offset;
      for (let side = 0; side < 2; side++) {
        const x = right - side;
        if (functionModules[y][x]) continue;
        const raw = bitIndex < bits.length ? bits[bitIndex++] === 1 : false;
        modules[y][x] = raw !== ((x + y) % 2 === 0);
      }
    }
  }
  return modules;
}

function appendBits(target: number[], value: number, count: number) {
  for (let bit = count - 1; bit >= 0; bit--) target.push((value >>> bit) & 1);
}

function bitsToBytes(bits: number[]) {
  const result: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | (bits[i + j] || 0);
    result.push(value);
  }
  return result;
}

function reedSolomonRemainder(data: number[], degree: number) {
  let generator = [1];
  for (let i = 0; i < degree; i++) {
    const next = Array(generator.length + 1).fill(0) as number[];
    generator.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= multiplyGf(coefficient, powerGf(i));
    });
    generator = next;
  }
  const remainder = Array(degree).fill(0) as number[];
  for (const byte of data) {
    const factor = byte ^ remainder[0];
    remainder.shift();
    remainder.push(0);
    for (let i = 0; i < degree; i++) remainder[i] ^= multiplyGf(generator[i + 1], factor);
  }
  return remainder;
}

function powerGf(exponent: number) {
  let result = 1;
  for (let i = 0; i < exponent; i++) result = multiplyGf(result, 2);
  return result;
}

function multiplyGf(left: number, right: number) {
  let result = 0;
  let a = left;
  let b = right;
  while (b > 0) {
    if (b & 1) result ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11d;
    b >>>= 1;
  }
  return result;
}

function drawFormatBits(modules: boolean[][], functionModules: boolean[][]) {
  const size = modules.length;
  const data = 0b01000;
  let remainder = data << 10;
  for (let bit = 14; bit >= 10; bit--) if ((remainder >>> bit) & 1) remainder ^= 0x537 << (bit - 10);
  const format = ((data << 10) | remainder) ^ 0x5412;
  const put = (x: number, y: number, bit: number) => {
    modules[y][x] = ((format >>> bit) & 1) !== 0;
    functionModules[y][x] = true;
  };
  for (let i = 0; i <= 5; i++) put(8, i, i);
  put(8, 7, 6);
  put(8, 8, 7);
  put(7, 8, 8);
  for (let i = 9; i < 15; i++) put(14 - i, 8, i);
  for (let i = 0; i < 8; i++) put(size - 1 - i, 8, i);
  for (let i = 8; i < 15; i++) put(8, size - 15 + i, i);
  modules[size - 8][8] = true;
  functionModules[size - 8][8] = true;
}
