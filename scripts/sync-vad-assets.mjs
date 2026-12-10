import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const outDir = path.join(rootDir, "public", "vad");

const ASSETS = [
  {
    src: path.join("node_modules", "@ricky0123", "vad-web", "dist", "silero_vad_v5.onnx"),
    dest: "silero_vad_v5.onnx"
  },
  {
    src: path.join("node_modules", "@ricky0123", "vad-web", "dist", "vad.worklet.bundle.min.js"),
    dest: "vad.worklet.bundle.min.js"
  },
  {
    src: path.join("node_modules", "onnxruntime-web", "dist", "ort-wasm-simd-threaded.wasm"),
    dest: "ort-wasm-simd-threaded.wasm"
  },
  {
    src: path.join("node_modules", "onnxruntime-web", "dist", "ort-wasm-simd-threaded.mjs"),
    dest: "ort-wasm-simd-threaded.mjs"
  }
];

fs.mkdirSync(outDir, { recursive: true });

let copied = 0;
for (const asset of ASSETS) {
  const srcPath = path.join(rootDir, asset.src);
  const destPath = path.join(outDir, asset.dest);

  if (!fs.existsSync(srcPath)) {
    console.error(`[sync-vad-assets] Missing required VAD asset: ${srcPath}`);
    process.exit(1);
  }

  const srcStat = fs.statSync(srcPath);
  const destExists = fs.existsSync(destPath);
  const destStat = destExists ? fs.statSync(destPath) : null;

  if (!destStat || destStat.size !== srcStat.size || destStat.mtimeMs < srcStat.mtimeMs) {
    fs.copyFileSync(srcPath, destPath);
    copied++;
  }
}

console.log(`[sync-vad-assets] Ready in public/vad (${copied} updated, ${ASSETS.length} total).`);
