(function (global) {
  "use strict";

  /**
   * Lightweight client-side plate ROI detector for Azure F1 / HF static.
   * Cascade methods (best score wins):
   *  1) bright rectangular blob (white/yellow plates on darker scene)
   *  2) edge-density sliding windows (contour / aspect heuristics)
   *  3) full-frame fallback when the upload is already a tight crop
   */

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function toGray(data, w, h) {
    var g = new Float32Array(w * h);
    for (var i = 0, p = 0; i < data.length; i += 4, p++) {
      g[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return g;
  }

  function downsample(srcCanvas, maxSide) {
    var sw = srcCanvas.width;
    var sh = srcCanvas.height;
    var scale = Math.min(1, maxSide / Math.max(sw, sh));
    var w = Math.max(1, Math.round(sw * scale));
    var h = Math.max(1, Math.round(sh * scale));
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(srcCanvas, 0, 0, w, h);
    return { canvas: c, ctx: ctx, scale: scale, w: w, h: h };
  }

  function integral(gray, w, h) {
    var ii = new Float64Array((w + 1) * (h + 1));
    for (var y = 1; y <= h; y++) {
      var row = 0;
      for (var x = 1; x <= w; x++) {
        row += gray[(y - 1) * w + (x - 1)];
        ii[y * (w + 1) + x] = ii[(y - 1) * (w + 1) + x] + row;
      }
    }
    return ii;
  }

  function rectSum(ii, w, x0, y0, x1, y1) {
    // inclusive-exclusive in image coords; ii is (w+1)*(h+1)
    var stride = w + 1;
    return (
      ii[y1 * stride + x1] -
      ii[y0 * stride + x1] -
      ii[y1 * stride + x0] +
      ii[y0 * stride + x0]
    );
  }

  function sobelXY(gray, w, h) {
    var mag = new Float32Array(w * h);
    var gxArr = new Float32Array(w * h);
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var i = y * w + x;
        var gx =
          -gray[i - w - 1] +
          gray[i - w + 1] -
          2 * gray[i - 1] +
          2 * gray[i + 1] -
          gray[i + w - 1] +
          gray[i + w + 1];
        var gy =
          -gray[i - w - 1] -
          2 * gray[i - w] -
          gray[i - w + 1] +
          gray[i + w - 1] +
          2 * gray[i + w] +
          gray[i + w + 1];
        var agx = Math.abs(gx);
        var agy = Math.abs(gy);
        gxArr[i] = agx;
        mag[i] = agx + agy;
      }
    }
    return { mag: mag, gx: gxArr };
  }

  function scoreWindow(iiGray, iiEdge, iiGx, w, h, x0, y0, bw, bh) {
    var x1 = x0 + bw;
    var y1 = y0 + bh;
    if (x0 < 1 || y0 < 1 || x1 >= w - 1 || y1 >= h - 1) return null;
    var area = bw * bh;
    if (area < 80) return null;

    var aspect = bw / bh;
    // VN car plates ~3–5; moto two-line ~1.1–2.4
    var aspectScore = 0;
    if (aspect >= 1.1 && aspect <= 2.4) aspectScore = 1.0; // moto-ish
    else if (aspect > 2.4 && aspect <= 5.2) aspectScore = 1.05; // car-ish
    else if (aspect >= 0.85 && aspect < 1.1) aspectScore = 0.5;
    else return null;

    var mean = rectSum(iiGray, w, x0, y0, x1, y1) / area;
    if (mean < 95) return null;

    var edgeMean = rectSum(iiEdge, w, x0, y0, x1, y1) / area;
    var gxMean = rectSum(iiGx, w, x0, y0, x1, y1) / area;

    // Interior glyph stroke density (vertical strokes from alphanumeric characters)
    var padX = Math.max(1, Math.floor(bw * 0.1));
    var padY = Math.max(1, Math.floor(bh * 0.14));
    var ix0 = x0 + padX;
    var iy0 = y0 + padY;
    var ix1 = x1 - padX;
    var iy1 = y1 - padY;
    var intArea = ix1 > ix0 && iy1 > iy0 ? (ix1 - ix0) * (iy1 - iy0) : area;
    var intGx =
      ix1 > ix0 && iy1 > iy0
        ? rectSum(iiGx, w, ix0, iy0, ix1, iy1) / intArea
        : gxMean;
    var intEdge =
      ix1 > ix0 && iy1 > iy0
        ? rectSum(iiEdge, w, ix0, iy0, ix1, iy1) / intArea
        : edgeMean;
    if (intGx < 18) return null;

    // Surrounding ring brightness — plates sit on darker bumpers/fenders
    var rx0 = Math.max(0, x0 - Math.max(4, Math.round(bw * 0.25)));
    var ry0 = Math.max(0, y0 - Math.max(4, Math.round(bh * 0.45)));
    var rx1 = Math.min(w, x1 + Math.max(4, Math.round(bw * 0.25)));
    var ry1 = Math.min(h, y1 + Math.max(4, Math.round(bh * 0.45)));
    var ringArea = Math.max(1, (rx1 - rx0) * (ry1 - ry0) - area);
    var ringMean =
      (rectSum(iiGray, w, rx0, ry0, rx1, ry1) - rectSum(iiGray, w, x0, y0, x1, y1)) /
      ringArea;
    var popDiff = mean - ringMean;
    var surroundScore = clamp(popDiff / 55, -0.4, 1.4);

    // Bright plate preference (white / light yellow)
    var bright = clamp((mean - 95) / 100, 0, 1.1);

    // Vertical-stroke character texture (high |gx|, strong ratio of |gx| to total edge)
    var strokeScore = clamp(intGx / 75, 0, 1.4);
    var gxRatio = intEdge > 1 ? intGx / intEdge : 0.5;
    var strokeRatioScore = gxRatio > 0.48 ? 0.6 : gxRatio > 0.38 ? 0.3 : 0;

    // Size preference: car 1-line plates can be ~0.8-2% of frame; moto plates ~2-25%
    var frac = area / (w * h);
    if (frac < 0.0075) return null;
    var sizeScore =
      frac > 0.55 ? 0.25 : frac >= 0.0085 && frac <= 0.35 ? 1.05 : 0.6;

    // Spatial prior: plates in gate/vehicle frames rarely sit at extreme top or bottom edges
    var cx = (x0 + bw * 0.5) / w;
    var cy = (y0 + bh * 0.5) / h;
    var spatial = 1.0;
    if (cy < 0.22 || cy > 0.88) spatial -= 1.6;
    else if (cy < 0.32) spatial -= 0.5;
    if (cx < 0.14 || cx > 0.86) spatial -= 0.7;

    var score =
      aspectScore * 0.9 +
      bright * 0.8 +
      surroundScore * 1.4 +
      strokeScore * 1.25 +
      strokeRatioScore +
      sizeScore * 0.7 +
      spatial * 0.9;

    return {
      x: x0,
      y: y0,
      w: bw,
      h: bh,
      score: score,
      mean: mean,
      edgeMean: edgeMean,
    };
  }

  function detectByWindows(iiGray, iiEdge, iiGx, w, h) {
    var best = null;
    var aspects = [1.3, 1.6, 2.0, 3.2, 3.8, 4.4];
    var step = Math.max(3, Math.floor(Math.min(w, h) * 0.025));
    for (var ai = 0; ai < aspects.length; ai++) {
      var aspect = aspects[ai];
      var minH = aspect >= 2.8 ? Math.max(14, Math.floor(h * 0.045)) : Math.max(24, Math.floor(h * 0.09));
      var maxH = aspect >= 2.8 ? Math.floor(h * 0.22) : Math.floor(h * 0.45);
      var hStep = Math.max(3, Math.floor(h * 0.022));
      for (var bh = minH; bh <= maxH; bh += hStep) {
        var bw = Math.round(bh * aspect);
        if (bw >= w - 4) continue;
        for (var y = 2; y + bh < h - 2; y += step) {
          for (var x = 2; x + bw < w - 2; x += step) {
            var s = scoreWindow(iiGray, iiEdge, iiGx, w, h, x, y, bw, bh);
            if (s && (!best || s.score > best.score)) best = s;
          }
        }
      }
    }
    return best;
  }

  function detectBrightBlob(gray, edges, iiGray, iiEdge, iiGx, w, h) {
    // Threshold bright pixels, find bright connected components and score with plate criteria
    var sorted = Array.prototype.slice.call(gray).sort(function (a, b) {
      return a - b;
    });
    var thr = sorted[Math.floor(sorted.length * 0.72)];
    thr = Math.max(thr, 120);
    var mask = new Uint8Array(w * h);
    for (var i = 0; i < gray.length; i++) {
      mask[i] = gray[i] >= thr && edges[i] > 8 ? 1 : gray[i] >= thr + 25 ? 1 : 0;
    }
    // Morphological close lightly via neighbor vote
    var closed = new Uint8Array(w * h);
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var idx = y * w + x;
        var n =
          mask[idx] +
          mask[idx - 1] +
          mask[idx + 1] +
          mask[idx - w] +
          mask[idx + w];
        closed[idx] = n >= 2 ? 1 : 0;
      }
    }

    // Connected components (4-conn) — score components with plate-like aspect + character strokes
    var seen = new Uint8Array(w * h);
    var best = null;
    var stack = new Int32Array(w * h);
    for (var sy = 1; sy < h - 1; sy++) {
      for (var sx = 1; sx < w - 1; sx++) {
        var start = sy * w + sx;
        if (!closed[start] || seen[start]) continue;
        var top = 0;
        stack[top++] = start;
        seen[start] = 1;
        var minX = sx,
          maxX = sx,
          minY = sy,
          maxY = sy,
          count = 0;
        while (top) {
          var p = stack[--top];
          var px = p % w;
          var py = (p / w) | 0;
          count++;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          var neigh = [p - 1, p + 1, p - w, p + w];
          for (var k = 0; k < 4; k++) {
            var q = neigh[k];
            if (q < 0 || q >= w * h || seen[q] || !closed[q]) continue;
            seen[q] = 1;
            stack[top++] = q;
          }
        }
        var bw = maxX - minX + 1;
        var bh = maxY - minY + 1;
        var aspect = bw / bh;
        var frac = (bw * bh) / (w * h);
        if (count < 60) continue;
        if (aspect < 0.85 || aspect > 5.5) continue;
        if (frac < 0.01 || frac > 0.65) continue;
        var fill = count / (bw * bh);
        if (fill < 0.28) continue;
        var ws = scoreWindow(iiGray, iiEdge, iiGx, w, h, minX, minY, bw, bh);
        if (!ws) continue;
        var score = ws.score + fill * 0.45;
        if (!best || score > best.score) {
          best = {
            x: minX,
            y: minY,
            w: bw,
            h: bh,
            score: score,
            method: "bright_blob",
          };
        }
      }
    }
    return best;
  }

  function expandBox(box, w, h, padFrac) {
    var padX = Math.round(box.w * padFrac);
    var padY = Math.round(box.h * padFrac);
    var x = clamp(box.x - padX, 0, w - 1);
    var y = clamp(box.y - padY, 0, h - 1);
    var x2 = clamp(box.x + box.w + padX, 1, w);
    var y2 = clamp(box.y + box.h + padY, 1, h);
    return {
      x: x,
      y: y,
      w: x2 - x,
      h: y2 - y,
      score: box.score,
      method: box.method,
      mean: box.mean,
      edgeMean: box.edgeMean,
    };
  }

  function mapToSource(box, scale, sw, sh) {
    var x = clamp(Math.floor(box.x / scale), 0, sw - 1);
    var y = clamp(Math.floor(box.y / scale), 0, sh - 1);
    var x2 = clamp(Math.ceil((box.x + box.w) / scale), 1, sw);
    var y2 = clamp(Math.ceil((box.y + box.h) / scale), 1, sh);
    return { x: x, y: y, w: x2 - x, h: y2 - y };
  }

  function isLikelyTightCrop(w, h, best) {
    if (!best) return true;
    var frac = (best.w * best.h) / (w * h);
    // If best ROI is weak or covers most of frame, treat as already-cropped plate
    return best.score < 3.4 || frac > 0.72;
  }

  /**
   * @param {HTMLCanvasElement} srcCanvas
   * @returns {{x:number,y:number,w:number,h:number,conf:number,method:string}}
   */
  function detectPlateRoi(srcCanvas) {
    var sw = srcCanvas.width;
    var sh = srcCanvas.height;
    if (!sw || !sh) {
      return { x: 0, y: 0, w: sw || 1, h: sh || 1, conf: 0.1, method: "empty" };
    }

    var ds = downsample(srcCanvas, 420);
    var img = ds.ctx.getImageData(0, 0, ds.w, ds.h);
    var gray = toGray(img.data, ds.w, ds.h);
    var grad = sobelXY(gray, ds.w, ds.h);
    var edges = grad.mag;
    var iiGray = integral(gray, ds.w, ds.h);
    var iiEdge = integral(edges, ds.w, ds.h);
    var iiGx = integral(grad.gx, ds.w, ds.h);

    var blob = detectBrightBlob(gray, edges, iiGray, iiEdge, iiGx, ds.w, ds.h);
    var winBest = detectByWindows(iiGray, iiEdge, iiGx, ds.w, ds.h);

    var best = null;
    if (blob && winBest) {
      var ix0 = Math.max(blob.x, winBest.x);
      var iy0 = Math.max(blob.y, winBest.y);
      var ix1 = Math.min(blob.x + blob.w, winBest.x + winBest.w);
      var iy1 = Math.min(blob.y + blob.h, winBest.y + winBest.h);
      var inter = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0);
      var winArea = Math.max(1, winBest.w * winBest.h);
      var winInsideBlob = inter / winArea > 0.7 && blob.score >= 4.2;
      best =
        winInsideBlob || blob.score >= winBest.score - 0.15
          ? blob
          : Object.assign({ method: "edge_window" }, winBest);
    } else if (blob) {
      best = blob;
    } else if (winBest) {
      best = Object.assign({ method: "edge_window" }, winBest);
    }

    if (!best || isLikelyTightCrop(ds.w, ds.h, best)) {
      // Full-frame / already cropped plate
      return {
        x: 0,
        y: 0,
        w: sw,
        h: sh,
        conf: best ? clamp(best.score / 6, 0.35, 0.7) : 0.4,
        method: "full_frame_fallback",
      };
    }

    best = expandBox(best, ds.w, ds.h, 0.06);
    var mapped = mapToSource(best, ds.scale, sw, sh);
    // Ensure minimum OCR-friendly size
    if (mapped.w < 40 || mapped.h < 16) {
      return { x: 0, y: 0, w: sw, h: sh, conf: 0.35, method: "full_frame_fallback" };
    }
    return {
      x: mapped.x,
      y: mapped.y,
      w: mapped.w,
      h: mapped.h,
      conf: clamp(best.score / 6.5, 0.45, 0.98),
      method: best.method || "edge_window",
    };
  }

  function sliceRoi(srcCanvas, roi, padXFrac, padYFrac) {
    var sx = roi.x;
    var sy = roi.y;
    var sw = roi.w;
    var sh = roi.h;
    var padX = Math.floor(sw * padXFrac);
    var padY = Math.floor(sh * padYFrac);
    var cx = sx + padX;
    var cy = sy + padY;
    var cw = Math.max(1, sw - 2 * padX);
    var ch = Math.max(1, sh - 2 * padY);
    var tmp = document.createElement("canvas");
    tmp.width = cw;
    tmp.height = ch;
    tmp.getContext("2d").drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
    return tmp;
  }

  function upscaleCanvas(src, scale, smooth) {
    var out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(src.width * scale));
    out.height = Math.max(1, Math.round(src.height * scale));
    var octx = out.getContext("2d");
    octx.imageSmoothingEnabled = !!smooth;
    if (smooth) octx.imageSmoothingQuality = "high";
    octx.drawImage(src, 0, 0, out.width, out.height);
    return out;
  }

  function padWhite(src, padPx) {
    var p = padPx || 20;
    var out = document.createElement("canvas");
    out.width = src.width + p * 2;
    out.height = src.height + p * 2;
    var octx = out.getContext("2d");
    octx.fillStyle = "#ffffff";
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(src, p, p);
    return out;
  }

  function toGrayContrastCanvas(src) {
    var c = document.createElement("canvas");
    c.width = src.width;
    c.height = src.height;
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    var id = ctx.getImageData(0, 0, c.width, c.height);
    var d = id.data;
    var hist = new Uint32Array(256);
    var n = c.width * c.height;
    var grays = new Uint8Array(n);
    for (var p = 0, q = 0; p < d.length; p += 4, q++) {
      var g = (0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]) | 0;
      grays[q] = g;
      hist[g]++;
    }
    // 2nd–98th percentile contrast stretch
    var loCut = Math.floor(n * 0.02);
    var hiCut = Math.floor(n * 0.98);
    var acc = 0, lo = 0, hi = 255;
    for (var i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= loCut) { lo = i; break; }
    }
    acc = 0;
    for (var j = 0; j < 256; j++) {
      acc += hist[j];
      if (acc >= hiCut) { hi = j; break; }
    }
    var span = Math.max(1, hi - lo);
    for (var p2 = 0, q2 = 0; p2 < d.length; p2 += 4, q2++) {
      var v = clamp(Math.round(((grays[q2] - lo) * 255) / span), 0, 255);
      d[p2] = d[p2 + 1] = d[p2 + 2] = v;
    }
    ctx.putImageData(id, 0, 0);
    return c;
  }

  function toOtsuCanvas(src) {
    var c = toGrayContrastCanvas(src);
    var ctx = c.getContext("2d", { willReadFrequently: true });
    var id = ctx.getImageData(0, 0, c.width, c.height);
    var d = id.data;
    var hist = new Uint32Array(256);
    var total = c.width * c.height;
    for (var p = 0; p < d.length; p += 4) hist[d[p]]++;
    var sum = 0;
    for (var i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, maxVar = -1, thr = 128;
    for (var t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      var wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      var mB = sumB / wB;
      var mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        thr = t;
      }
    }
    for (var p2 = 0; p2 < d.length; p2 += 4) {
      var v = d[p2] >= thr ? 255 : 0;
      d[p2] = d[p2 + 1] = d[p2 + 2] = v;
    }
    ctx.putImageData(id, 0, 0);
    return c;
  }

  /**
   * Build OCR-ready crop variants: trim dark plate borders, add a white quiet-zone
   * margin (prevents Tesseract from reading frame edges as '1' and improves 2-line
   * motorbike plate segmentation), and provide gray-contrast + Otsu binary crops.
   * @returns {HTMLCanvasElement[]}
   */
  function preprocessPlateCropVariants(srcCanvas, roi) {
    var trimStd = sliceRoi(srcCanvas, roi, 0.075, 0.085);
    var trimTight = sliceRoi(srcCanvas, roi, 0.095, 0.105);
    var trimLight = sliceRoi(srcCanvas, roi, 0.045, 0.055);
    var scale = roi.w < 260 ? 3 : 2.2;
    return [
      padWhite(upscaleCanvas(toGrayContrastCanvas(trimStd), scale, true), 24),
      padWhite(toOtsuCanvas(upscaleCanvas(trimStd, scale, true)), 24),
      padWhite(upscaleCanvas(toGrayContrastCanvas(trimTight), scale, true), 24),
      padWhite(upscaleCanvas(toGrayContrastCanvas(trimLight), scale, true), 24),
    ];
  }

  /** @returns {HTMLCanvasElement} primary crop (compat) */
  function preprocessPlateCrop(srcCanvas, roi) {
    return preprocessPlateCropVariants(srcCanvas, roi)[0];
  }

  function drawRoiOverlay(ctx, roi, label) {
    if (!ctx || !roi) return;
    var lw = Math.max(2, Math.round(Math.min(ctx.canvas.width, ctx.canvas.height) / 180));
    ctx.save();
    ctx.strokeStyle = "#22d3ee";
    ctx.lineWidth = lw;
    ctx.strokeRect(roi.x + lw / 2, roi.y + lw / 2, roi.w - lw, roi.h - lw);
    var text = label || "plate ROI";
    ctx.font = Math.max(14, Math.round(ctx.canvas.width / 40)) + "px sans-serif";
    ctx.fillStyle = "rgba(11,18,32,0.75)";
    var tw = ctx.measureText(text).width + 10;
    var th = Math.max(18, Math.round(ctx.canvas.width / 36));
    var ty = Math.max(th + 4, roi.y - 4);
    ctx.fillRect(roi.x, ty - th, tw, th);
    ctx.fillStyle = "#22d3ee";
    ctx.fillText(text, roi.x + 5, ty - 5);
    ctx.restore();
  }

  global.PlatesRoi = {
    detectPlateRoi: detectPlateRoi,
    preprocessPlateCrop: preprocessPlateCrop,
    preprocessPlateCropVariants: preprocessPlateCropVariants,
    drawRoiOverlay: drawRoiOverlay,
  };
})(typeof window !== "undefined" ? window : globalThis);
