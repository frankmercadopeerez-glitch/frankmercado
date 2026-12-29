// Only these browser assets are needed. Keep the photos and OCR on the device.
const { copyFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const target = join(__dirname, "../finanzas/reader-v1");
mkdirSync(target, { recursive: true });
const assets = {
  "tesseract.esm.min.js": "tesseract.js/dist/tesseract.esm.min.js",
  "tesseract.min.js.LICENSE.txt": "tesseract.js/dist/tesseract.min.js.LICENSE.txt",
  "worker.min.js": "tesseract.js/dist/worker.min.js",
  "worker.min.js.LICENSE.txt": "tesseract.js/dist/worker.min.js.LICENSE.txt",
  "LICENSE.txt": "tesseract.js-core/LICENSE",
  "tesseract-core-lstm.wasm.js": "tesseract.js-core/tesseract-core-lstm.wasm.js",
  "tesseract-core-simd-lstm.wasm.js": "tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
  "spa.traineddata.gz": "@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz",
};
for (const [name, source] of Object.entries(assets)) {
  copyFileSync(require.resolve(source), join(target, name));
}
