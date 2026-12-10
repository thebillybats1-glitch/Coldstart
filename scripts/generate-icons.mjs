import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

// Precompute CRC32 table for PNG chunk encoding
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0))
  ]);
}

function insideRoundedRect(x, y, rx, ry, rw, rh, radius) {
  if (x < rx || x > rx + rw || y < ry || y > ry + rh) return false;
  const cx = Math.min(Math.max(x, rx + radius), rx + rw - radius);
  const cy = Math.min(Math.max(y, ry + radius), ry + rh - radius);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const invDenom = 1 / (dot00 * dot11 - dot01 * dot01);
  const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
  const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function insideCircle(x, y, cx, cy, r) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function backgroundGradient(nx, ny) {
  const t = Math.min(1, Math.max(0, (nx + ny) * 0.5));
  if (t < 0.55) {
    const k = t / 0.55;
    return [
      Math.round(lerp(20, 15, k)),
      Math.round(lerp(184, 118, k)),
      Math.round(lerp(166, 110, k))
    ];
  }
  const k = (t - 0.55) / 0.45;
  return [
    Math.round(lerp(15, 17, k)),
    Math.round(lerp(118, 94, k)),
    Math.round(lerp(110, 89, k))
  ];
}

function sampleIconPixel(nx, ny, maskable) {
  // For maskable icons, keep foreground emblem within the safe 68% inner zone
  const bg = backgroundGradient(nx, ny);
  if (!maskable && !insideRoundedRect(nx, ny, 0, 0, 1, 1, 116 / 512)) {
    return [0, 0, 0, 0];
  }

  const scale = maskable ? 0.68 : 1.0;
  const ex = (nx - 0.5) / scale + 0.5;
  const ey = (ny - 0.5) / scale + 0.5;

  // Speech bubble in 0..1 emblem coordinates
  const inBubbleBody = insideRoundedRect(
    ex,
    ey,
    116 / 512,
    116 / 512,
    280 / 512,
    236 / 512,
    56 / 512
  );
  const inBubbleTail = pointInTriangle(
    ex,
    ey,
    136 / 512,
    330 / 512,
    232 / 512,
    350 / 512,
    140 / 512,
    406 / 512
  );

  // Soundwave bars inside speech bubble
  const inBar1 = insideRoundedRect(ex, ey, 192 / 512, 212 / 512, 24 / 512, 52 / 512, 12 / 512);
  const inBar2 = insideRoundedRect(ex, ey, 244 / 512, 176 / 512, 24 / 512, 124 / 512, 12 / 512);
  const inBar3 = insideRoundedRect(ex, ey, 296 / 512, 198 / 512, 24 / 512, 80 / 512, 12 / 512);

  // Warm amber live accent dot
  const inAmberDot = insideCircle(ex, ey, 378 / 512, 134 / 512, 24 / 512);

  if (inAmberDot) {
    return [245, 158, 11, 255];
  }
  if (inBar1 || inBar2 || inBar3) {
    return [15, 118, 110, 255];
  }
  if (inBubbleBody || inBubbleTail) {
    return [255, 255, 255, 255];
  }
  return [bg[0], bg[1], bg[2], 255];
}

function renderIcon(size, { maskable }) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4;
  const invSamples2 = 1 / (samples * samples);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const nx = (x + (sx + 0.5) / samples) / size;
          const ny = (y + (sy + 0.5) / samples) / size;
          const [sr, sg, sb, sa] = sampleIconPixel(nx, ny, maskable);
          // Premultiply alpha for clean antialiasing on rounded corners
          const alphaNorm = sa / 255;
          r += sr * alphaNorm;
          g += sg * alphaNorm;
          b += sb * alphaNorm;
          a += sa;
        }
      }

      const avgA = a * invSamples2;
      const idx = (y * size + x) * 4;
      if (avgA > 0.5) {
        const invAlphaNorm = 255 / avgA;
        rgba[idx] = Math.min(255, Math.round(r * invSamples2 * invAlphaNorm));
        rgba[idx + 1] = Math.min(255, Math.round(g * invSamples2 * invAlphaNorm));
        rgba[idx + 2] = Math.min(255, Math.round(b * invSamples2 * invAlphaNorm));
        rgba[idx + 3] = Math.min(255, Math.round(avgA));
      } else {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
  }

  return encodePng(size, size, rgba);
}

const outDir = path.resolve("public");
mkdirSync(outDir, { recursive: true });

const targets = [
  { file: "pwa-192x192.png", size: 192, maskable: false },
  { file: "pwa-512x512.png", size: 512, maskable: false },
  { file: "pwa-maskable-512x512.png", size: 512, maskable: true },
  { file: "apple-touch-icon.png", size: 180, maskable: true }
];

for (const target of targets) {
  const png = renderIcon(target.size, { maskable: target.maskable });
  const dest = path.join(outDir, target.file);
  writeFileSync(dest, png);
  console.log(`Generated ${dest} (${png.length} bytes)`);
}
