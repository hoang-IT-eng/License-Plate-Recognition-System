(function (global) {
  "use strict";

  var WHITELIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  var NOISE = /^(VIETNAM|VIET|NAM|VN|PLATE|OCR|SAMPLE)$/i;
  // VN plate-ish: starts with 2 digits + letter, or has a long digit run
  var PLATEY = /(?:\d{2}[A-Z]\d?[A-Z0-9]*)|(?:\d{4,})/;

  function normalizePlate(text) {
    return String(text || "")
      .replace(/[^A-Z0-9\n ]/gi, "")
      .toUpperCase()
      .trim();
  }

  function cleanToken(t) {
    return String(t || "")
      .replace(/[^A-Z0-9]/gi, "")
      .toUpperCase();
  }

  function plateGuess(words, fullText) {
    var tokens = (words || [])
      .map(function (w) {
        return cleanToken(w.text);
      })
      .filter(function (t) {
        return t && t.length >= 2 && !NOISE.test(t);
      });

    var joined = tokens.join("");
    if (joined && PLATEY.test(joined)) return joined;
    if (joined && /\d/.test(joined)) return joined;

    var fromFull = normalizePlate(fullText)
      .split(/[\s\n]+/)
      .map(cleanToken)
      .filter(function (t) {
        return t && !NOISE.test(t);
      });
    var fullJoined = fromFull.join("");
    if (fullJoined && PLATEY.test(fullJoined)) return fullJoined;
    if (fullJoined && /\d/.test(fullJoined)) return fullJoined;

    // Last resort: strip noise words from raw full text
    var raw = cleanToken(normalizePlate(fullText).replace(/\s+/g, ""));
    raw = raw.replace(/VIETNAM/g, "").replace(/VIET/g, "").replace(/NAM/g, "");
    return raw || joined || fullJoined || "";
  }

  function canvasFromSource(source) {
    if (source && source.tagName === "CANVAS") {
      return Promise.resolve(source);
    }
    return new Promise(function (resolve, reject) {
      var url = null;
      var img = new Image();
      img.onload = function () {
        var c = document.createElement("canvas");
        c.width = img.naturalWidth || img.width;
        c.height = img.naturalHeight || img.height;
        c.getContext("2d").drawImage(img, 0, 0);
        if (url) URL.revokeObjectURL(url);
        resolve(c);
      };
      img.onerror = function () {
        if (url) URL.revokeObjectURL(url);
        reject(new Error("Failed to decode image for ROI OCR"));
      };
      if (typeof Blob !== "undefined" && source instanceof Blob) {
        url = URL.createObjectURL(source);
        img.src = url;
      } else if (typeof source === "string") {
        img.src = source;
      } else {
        reject(new Error("Unsupported OCR source"));
      }
    });
  }

  function tesseractOnCanvas(canvas, psm) {
    if (!global.Tesseract || typeof global.Tesseract.recognize !== "function") {
      return Promise.reject(new Error("Tesseract.js not loaded"));
    }
    return global.Tesseract.recognize(canvas, "eng", {
      tessedit_char_whitelist: WHITELIST,
      tessedit_pageseg_mode: String(psm || "6"),
    }).then(function (result) {
      return result.data || {};
    });
  }

  function wordsFromData(data) {
    return (data.words || [])
      .filter(function (w) {
        var t = cleanToken(w.text);
        return (w.confidence || 0) > 40 && t.length >= 2 && !NOISE.test(t);
      })
      .map(function (w) {
        return {
          text: cleanToken(w.text),
          conf: Number(((w.confidence || 0) / 100).toFixed(4)),
          source: "tesseract_js_crop",
        };
      });
  }

  var TO_DIGIT = { O: "0", D: "0", Q: "0", I: "1", L: "1", Z: "2", S: "5", G: "6", B: "8" };
  // VN series letter excludes I, J, O, Q, W (never issued on VN plates)
  var TO_LETTER = { "0": "D", "2": "Z", "4": "A", "5": "S", "6": "G", "8": "B" };
  var VN_SERIES = /^[ABCDEFGHKLMNPRSTUVXYZ]$/;

  function mapChars(str, table) {
    var out = "";
    var edits = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
      var mapped = table[ch] || ch;
      if (mapped !== ch) edits++;
      out += mapped;
    }
    return { text: out, edits: edits };
  }

  function tryFixVnLength(s) {
    if (s.length === 9) {
      // 2-line motorbike 5-digit: DD L [A-Z0-9] DDDDD
      var p9 = mapChars(s.slice(0, 2), TO_DIGIT);
      var l9 = mapChars(s.slice(2, 3), TO_LETTER);
      var s9 = s.slice(3, 4);
      var d9 = mapChars(s.slice(4, 9), TO_DIGIT);
      var cand9 = p9.text + l9.text + s9 + d9.text;
      if (/^\d{2}/.test(cand9) && VN_SERIES.test(l9.text) && /^[A-Z0-9]$/.test(s9) && /\d{5}$/.test(cand9)) {
        return { text: cand9, edits: p9.edits + l9.edits + d9.edits };
      }
    }
    if (s.length === 8) {
      // 1-line car/van 5-digit: DD L DDDDD
      var p8 = mapChars(s.slice(0, 2), TO_DIGIT);
      var l8 = mapChars(s.slice(2, 3), TO_LETTER);
      var d8 = mapChars(s.slice(3, 8), TO_DIGIT);
      var cand8 = p8.text + l8.text + d8.text;
      if (/^\d{2}/.test(cand8) && VN_SERIES.test(l8.text) && /\d{5}$/.test(cand8)) {
        return { text: cand8, edits: p8.edits + l8.edits + d8.edits };
      }
      // 2-letter series 4-digit: DD LL DDDD
      var l8b = mapChars(s.slice(2, 4), TO_LETTER);
      var d8b = mapChars(s.slice(4, 8), TO_DIGIT);
      var cand8b = p8.text + l8b.text + d8b.text;
      if (/^\d{2}[A-Z]{2}\d{4}$/.test(cand8b) && VN_SERIES.test(l8b.text.charAt(0))) {
        return { text: cand8b, edits: p8.edits + l8b.edits + d8b.edits };
      }
    }
    if (s.length === 7) {
      // 1-line car 4-digit: DD L DDDD
      var p7 = mapChars(s.slice(0, 2), TO_DIGIT);
      var l7 = mapChars(s.slice(2, 3), TO_LETTER);
      var d7 = mapChars(s.slice(3, 7), TO_DIGIT);
      var cand7 = p7.text + l7.text + d7.text;
      if (/^\d{2}/.test(cand7) && VN_SERIES.test(l7.text) && /\d{4}$/.test(cand7)) {
        return { text: cand7, edits: p7.edits + l7.edits + d7.edits };
      }
    }
    return null;
  }

  /**
   * Position-aware VN plate cleanup: fixes common OCR confusions (e.g. 6->G in
   * series position, O->0 in digits) and strips stray leading/trailing border
   * bars ('1'/'I'/'L') when the remaining substring is a valid VN plate.
   */
  function correctVnPlate(raw) {
    var clean = cleanToken(raw);
    if (!clean) return "";
    var candidates = [];
    function consider(sub, trimPenalty) {
      var res = tryFixVnLength(sub);
      if (res) candidates.push({ text: res.text, cost: res.edits * 2 + trimPenalty });
    }
    consider(clean, 0);
    if (clean.length >= 8 && clean.length <= 10 && /^[1IL]/.test(clean)) {
      consider(clean.slice(1), 1);
    }
    if (clean.length >= 8 && clean.length <= 10 && /[1IL]$/.test(clean)) {
      consider(clean.slice(0, -1), 1);
    }
    if (clean.length >= 9 && clean.length <= 11 && /^[1IL].*[1IL]$/.test(clean)) {
      consider(clean.slice(1, -1), 1.5);
    }
    if (!candidates.length) return clean;
    candidates.sort(function (a, b) {
      return a.cost - b.cost || b.text.length - a.text.length;
    });
    return candidates[0].text;
  }

  function vnPlateScore(guess) {
    if (!guess) return -10;
    var score = 0;
    if (/^\d{2}[A-Z][A-Z0-9]\d{5}$/.test(guess)) score += 16; // 9-char moto
    else if (/^\d{2}[A-Z]\d{5}$/.test(guess)) score += 15; // 8-char car
    else if (/^\d{2}[A-Z]{1,2}\d{4}$/.test(guess)) score += 13; // 7-8 char 4-digit
    else {
      if (/\d{2}[A-Z]/.test(guess)) score += 5;
      if (/\d{4,}/.test(guess)) score += 3;
      if (/\d/.test(guess)) score += 1;
      if (guess.length >= 7 && guess.length <= 9) score += 2;
    }
    if (NOISE.test(guess)) score -= 8;
    return score;
  }

  function pickBestOcr(results) {
    var best = results[0];
    var bestScore = -999;
    for (var i = 0; i < results.length; i++) {
      var r = results[i];
      var rawGuess = plateGuess(r.words, r.fullText);
      var guess = correctVnPlate(rawGuess);
      var score = vnPlateScore(guess) + Math.min(3, r.words.length) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = r;
        best.guess = guess;
      }
    }
    best.guess = best.guess || correctVnPlate(plateGuess(best.words, best.fullText));
    return best;
  }

  /**
   * Plate ROI → preprocess → OCR on crop only (not full-frame).
   * @param {HTMLCanvasElement|Blob|File} source
   * @param {{drawOn?: CanvasRenderingContext2D, sourceCanvas?: HTMLCanvasElement}} [opts]
   */
  function recognizePlate(source, opts) {
    opts = opts || {};
    return canvasFromSource(opts.sourceCanvas || source).then(function (fullCanvas) {
      var roiApi = global.PlatesRoi;
      if (!roiApi) {
        return Promise.reject(new Error("PlatesRoi not loaded"));
      }
      var roi = roiApi.detectPlateRoi(fullCanvas);
      var variants =
        typeof roiApi.preprocessPlateCropVariants === "function"
          ? roiApi.preprocessPlateCropVariants(fullCanvas, roi)
          : [roiApi.preprocessPlateCrop(fullCanvas, roi)];

      if (opts.drawOn) {
        try {
          opts.drawOn.drawImage(fullCanvas, 0, 0);
        } catch (e) {
          /* ignore */
        }
        roiApi.drawRoiOverlay(opts.drawOn, roi, "ROI");
      }

      // OCR each crop variant (PSM 6); keep best VN-plate match
      return Promise.all(
        variants.map(function (crop) {
          return tesseractOnCanvas(crop, "6");
        })
      ).then(function (datas) {
        var parsed = datas.map(function (data) {
          return {
            words: wordsFromData(data),
            fullText: normalizePlate(data.text),
          };
        });
        var best = pickBestOcr(parsed);
        var guess = best.guess || "";
        var detConf = Number(
          (
            best.words.reduce(function (a, w) {
              return a + (w.conf || 0);
            }, 0) / Math.max(1, best.words.length) || roi.conf || 0.5
          ).toFixed(4)
        );

        var detections = [
          {
            bbox: [roi.x, roi.y, roi.x + roi.w, roi.y + roi.h],
            text: guess,
            conf: detConf,
            source: "roi_" + (roi.method || "detect") + "+tesseract",
            roi_method: roi.method,
            roi_conf: Number((roi.conf || 0).toFixed(4)),
          },
        ];

        if (opts.drawOn) {
          try {
            opts.drawOn.drawImage(fullCanvas, 0, 0);
          } catch (e) {
            /* ignore */
          }
          var badge = guess ? formatVnPlate(guess) : "ROI";
          roiApi.drawRoiOverlay(opts.drawOn, roi, badge);
        }

        return {
          ok: true,
          runtime: "tesseract.js-browser+roi",
          note: "Client plate ROI → preprocess → OCR crop only (YOLO skipped on F1 / HF static)",
          count: detections.length,
          detections: detections,
          roi: {
            bbox: [roi.x, roi.y, roi.x + roi.w, roi.y + roi.h],
            method: roi.method,
            conf: Number((roi.conf || 0).toFixed(4)),
          },
          full_text: best.fullText,
          plate_guess: guess,
          words: best.words,
        };
      });
    });
  }

  function formatVnPlate(text) {
    var clean = cleanToken(text);
    if (!clean) return "";
    // 9-char 2-line motorbike (5-digit serial): 29B168245 -> 29B1-682.45
    var m = clean.match(/^(\d{2}[A-Z][A-Z0-9])(\d{3})(\d{2})$/);
    if (m) return m[1] + "-" + m[2] + "." + m[3];
    // 8-char 1-line car/van (5-digit serial): 51G88899 -> 51G-888.99
    m = clean.match(/^(\d{2}[A-Z])(\d{3})(\d{2})$/);
    if (m) return m[1] + "-" + m[2] + "." + m[3];
    // 8-char 2-letter series (4-digit serial): 29MD1234 -> 29MD-1234
    m = clean.match(/^(\d{2}[A-Z]{2})(\d{4})$/);
    if (m) return m[1] + "-" + m[2];
    // 7-char 1-line car (4-digit serial): 51G8889 -> 51G-8889
    m = clean.match(/^(\d{2}[A-Z])(\d{4})$/);
    if (m) return m[1] + "-" + m[2];
    return clean;
  }

  global.PlatesOcr = {
    recognizePlate: recognizePlate,
    normalizePlate: normalizePlate,
    correctVnPlate: correctVnPlate,
    formatVnPlate: formatVnPlate,
  };
})(typeof window !== "undefined" ? window : globalThis);
