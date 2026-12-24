// Image clean-up before text recognition. Pure functions on grayscale arrays,
// so the same code runs in the browser and in the test script.
(function (root) {
  function resize(g, w, h, nw, nh) {
    const o = new Uint8ClampedArray(nw * nh), sx = w / nw, sy = h / nh;
    for (let y = 0; y < nh; y++) {
      const fy = Math.min(h - 1, (y + 0.5) * sy - 0.5), y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(h - 1, y0 + 1), dy = fy - y0;
      for (let x = 0; x < nw; x++) {
        const fx = Math.min(w - 1, (x + 0.5) * sx - 0.5), x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(w - 1, x0 + 1), dx = fx - x0;
        const a = g[y0 * w + x0], b = g[y0 * w + x1], c = g[y1 * w + x0], d = g[y1 * w + x1];
        o[y * nw + x] = (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy;
      }
    }
    return o;
  }
  function median3(g, w, h) {
    const o = new Uint8ClampedArray(g.length), v = new Array(9);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let k = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const yy = Math.min(h - 1, Math.max(0, y + j)), xx = Math.min(w - 1, Math.max(0, x + i));
        v[k++] = g[yy * w + xx];
      }
      v.sort((p, q) => p - q); o[y * w + x] = v[4];
    }
    return o;
  }
  // Bradley adaptive threshold: dark if below (1 - t) of the local mean.
  function threshold(g, w, h, t) {
    const s = Math.max(15, Math.round(w / 24)) | 1, r = s >> 1, I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
    const o = new Uint8ClampedArray(g.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      const sum = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      o[y * w + x] = g[y * w + x] < mean * (1 - t) ? 0 : 255;
    }
    return o;
  }
  // Box blur with a large window, used to even out shadows and uneven light.
  function boxMean(g, w, h, s) {
    const r = s >> 1, I = new Float64Array((w + 1) * (h + 1)), o = new Float32Array(g.length);
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      o[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
    return o;
  }
  function flatten(g, w, h) {
    const m = boxMean(g, w, h, Math.max(31, Math.round(w / 12)) | 1), o = new Uint8ClampedArray(g.length);
    for (let i = 0; i < g.length; i++) o[i] = Math.min(255, 255 * g[i] / Math.max(1, m[i]) * 0.97);
    return o;
  }
  // Form boxes and underlines confuse text recognition. This whitens long
  // horizontal and vertical dark runs. Runs must be much longer than a word's
  // top line (Hindi letters hang from a line), so words are kept.
  function removeLines(g, w, h) {
    const m = boxMean(g, w, h, Math.max(31, Math.round(w / 24)) | 1), dark = new Uint8Array(g.length);
    for (let i = 0; i < g.length; i++) dark[i] = g[i] < m[i] * 0.8 ? 1 : 0;
    const o = new Uint8ClampedArray(g), H = Math.round(w / 6), V = Math.round(h / 10);
    for (let y = 0; y < h; y++) { let x = 0; while (x < w) { if (!dark[y * w + x]) { x++; continue; } let e = x; while (e < w && dark[y * w + e]) e++; if (e - x >= H) for (let k = x; k < e; k++) o[y * w + k] = Math.min(255, m[y * w + k]); x = e; } }
    for (let x = 0; x < w; x++) { let y = 0; while (y < h) { if (!dark[y * w + x]) { y++; continue; } let e = y; while (e < h && dark[e * w + x]) e++; if (e - y >= V) for (let k = y; k < e; k++) o[k * w + x] = Math.min(255, m[k * w + x]); y = e; } }
    return o;
  }
  // Returns {data, width, height}: a cleaned grayscale page.
  function clean(gray, w, h, opts) {
    const o = Object.assign({ median: false, flatten: false, lines: true, binarize: 0 }, opts || {});
    let g = gray, W = w, H = h;
    const target = W < 1600 ? 1800 : W > 2600 ? 2200 : W;
    if (target !== W) { const nh = Math.round(H * target / W); g = resize(g, W, H, target, nh); W = target; H = nh; }
    if (o.median) g = median3(g, W, H);
    if (o.flatten) g = flatten(g, W, H);
    if (o.lines) g = removeLines(g, W, H);
    if (o.binarize) g = threshold(g, W, H, o.binarize);
    return { data: g, width: W, height: H };
  }
  root.Prep = { clean, resize, median3, threshold, flatten, removeLines };
})(typeof window !== 'undefined' ? window : globalThis);
