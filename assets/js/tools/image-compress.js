/* 我的工具 —— 图片压缩
 * 纯浏览器本地处理：优先保留原尺寸；有损格式在不低于画质下限的前提下用最高质量编码，
 * 最低画质仍超标时按需等比缩小；PNG 无损，只通过缩小尺寸达标。每张输出严格不超过目标大小。 */
(function (MT) {
  'use strict';

  var el = MT.util.el;
  var ui = MT.ui;

  var MIN_SIDE = 16;
  var MAX_TARGET_BYTES = 10 * 1024 * 1024 * 1024;
  var MOBILE_MAX_FILES = 9;
  var MOBILE_MAX_FILE_BYTES = 25 * 1024 * 1024;
  var MOBILE_MAX_PIXELS = 24 * 1000 * 1000;

  var DEFAULTS = {
    target: 500,
    unit: 'KB',
    format: 'jpeg',
    minQuality: 60,
    allowResize: true,
    suffix: '_压缩'
  };

  var TARGET_PRESETS = [
    { label: '100 KB', target: 100, unit: 'KB' },
    { label: '200 KB', target: 200, unit: 'KB' },
    { label: '500 KB', target: 500, unit: 'KB' },
    { label: '1 MB', target: 1, unit: 'MB' },
    { label: '2 MB', target: 2, unit: 'MB' }
  ];

  var OUTPUT_MIME = {
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp'
  };

  var MIME_EXT = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp'
  };

  /* ================================================================ 通用小工具 */

  function clamp(v, min, max) {
    v = Number(v);
    if (!isFinite(v)) return min;
    return v < min ? min : v > max ? max : v;
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function baseName(name) {
    return String(name || '').replace(/\.[^.]+$/, '') || '图片';
  }

  function extOf(name) {
    var m = /\.([^.]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return parseFloat((n / 1024).toFixed(1)) + ' KB';
    return parseFloat((n / 1024 / 1024).toFixed(2)) + ' MB';
  }

  function targetBytes(p) {
    var mult = p.unit === 'MB' ? 1024 * 1024 : 1024;
    return Math.round(Number(p.target) * mult);
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'download';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function timestampName() {
    var d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes());
  }

  function uniqueName(name, used) {
    var key = name.toLowerCase();
    if (!used[key]) {
      used[key] = true;
      return name;
    }
    var dot = name.lastIndexOf('.');
    var base = dot > 0 ? name.slice(0, dot) : name;
    var ext = dot > 0 ? name.slice(dot) : '';
    var n = 1;
    while (used[(base + ' (' + n + ')' + ext).toLowerCase()]) n++;
    var result = base + ' (' + n + ')' + ext;
    used[result.toLowerCase()] = true;
    return result;
  }

  function sourceMime(item) {
    var t = String((item.file && item.file.type) || '').toLowerCase();
    if (t === 'image/jpg') t = 'image/jpeg';
    if (t === 'image/jpeg' || t === 'image/webp' || t === 'image/png') return t;
    if (item.ext === 'jpg' || item.ext === 'jpeg') return 'image/jpeg';
    if (item.ext === 'webp') return 'image/webp';
    if (item.ext === 'png') return 'image/png';
    return '';
  }

  function mimeForFormat(format) {
    return OUTPUT_MIME[format] || OUTPUT_MIME.jpeg;
  }

  function extensionForMime(mime) {
    return MIME_EXT[mime] || '.jpg';
  }

  function isLosslessMime(mime) {
    return mime === 'image/png';
  }

  function mimeLabel(mime) {
    if (mime === 'image/webp') return 'WebP';
    if (mime === 'image/png') return 'PNG';
    if (mime === 'image/jpeg') return 'JPG';
    return '图片';
  }

  function sizeChangeText(before, after) {
    if (!(before > 0)) return '';
    if (after < before) return '省 ' + Math.round((1 - after / before) * 100) + '%';
    if (after > before) return '增大 ' + Math.round((after / before - 1) * 100) + '%';
    return '大小不变';
  }

  /* ================================================================ ZIP（仅存储，不压缩） */

  var CRC_TABLE = null;

  function crc32(u8) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) {
          c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        CRC_TABLE[n] = c >>> 0;
      }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) {
      crc = CRC_TABLE[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function makeZipBlob(entries) {
    var now = new Date();
    var dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    var dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    var enc = new TextEncoder();

    return Promise.all(entries.map(function (e) { return e.blob.arrayBuffer(); })).then(function (buffers) {
      var parts = [];
      var central = [];
      var offset = 0;

      for (var i = 0; i < entries.length; i++) {
        var data = new Uint8Array(buffers[i]);
        var nameBytes = enc.encode(entries[i].name);
        var crc = crc32(data);

        var lh = new Uint8Array(30 + nameBytes.length);
        var dv = new DataView(lh.buffer);
        dv.setUint32(0, 0x04034b50, true);
        dv.setUint16(4, 20, true);
        dv.setUint16(6, 0x0800, true);
        dv.setUint16(8, 0, true);
        dv.setUint16(10, dosTime, true);
        dv.setUint16(12, dosDate, true);
        dv.setUint32(14, crc, true);
        dv.setUint32(18, data.length, true);
        dv.setUint32(22, data.length, true);
        dv.setUint16(26, nameBytes.length, true);
        dv.setUint16(28, 0, true);
        lh.set(nameBytes, 30);
        parts.push(lh, data);

        var ch = new Uint8Array(46 + nameBytes.length);
        var cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, dosTime, true);
        cv.setUint16(14, dosDate, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, data.length, true);
        cv.setUint32(24, data.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        ch.set(nameBytes, 46);
        central.push(ch);

        offset += lh.length + data.length;
      }

      var cdSize = 0;
      for (var j = 0; j < central.length; j++) cdSize += central[j].length;

      var eocd = new Uint8Array(22);
      var ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, entries.length, true);
      ev.setUint16(10, entries.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);

      var out = new Uint8Array(offset + cdSize + 22);
      var pos = 0;
      parts.forEach(function (p) { out.set(p, pos); pos += p.length; });
      central.forEach(function (p) { out.set(p, pos); pos += p.length; });
      out.set(eocd, pos);
      return new Blob([out], { type: 'application/zip' });
    });
  }

  /* ================================================================ 编码 */

  function supportsWebp() {
    return new Promise(function (resolve) {
      try {
        var c = document.createElement('canvas');
        c.width = 1;
        c.height = 1;
        c.toBlob(function (blob) {
          resolve(!!blob && blob.type === 'image/webp');
        }, 'image/webp', 0.8);
      } catch (e) {
        resolve(false);
      }
    });
  }

  function encodeCanvas(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      try {
        canvas.toBlob(function (blob) {
          if (!blob) {
            reject(new Error('浏览器编码失败（图片可能过大）'));
            return;
          }
          if (blob.type !== mime) {
            reject(new Error('当前浏览器不支持导出 ' + mimeLabel(mime)));
            return;
          }
          resolve(blob);
        }, mime, quality);
      } catch (e) {
        reject(new Error('浏览器编码失败：' + ((e && e.message) || e)));
      }
    });
  }

  function makeEncoder(item, mime) {
    var canvas = document.createElement('canvas');
    var c = canvas.getContext('2d');

    return function (w, h, quality) {
      if (!c) return Promise.reject(new Error('浏览器不支持 Canvas'));
      canvas.width = w;
      canvas.height = h;
      c.clearRect(0, 0, w, h);
      if (mime === 'image/jpeg') {
        c.fillStyle = '#ffffff';
        c.fillRect(0, 0, w, h);
      }
      c.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in c) c.imageSmoothingQuality = 'high';
      c.drawImage(item.bitmap, 0, 0, w, h);
      return encodeCanvas(canvas, mime, quality);
    };
  }

  function dimensionsFor(width, height, longSide) {
    var max = Math.max(width, height);
    if (longSide >= max) return { w: width, h: height };
    var ratio = longSide / max;
    return {
      w: Math.max(1, Math.round(width * ratio)),
      h: Math.max(1, Math.round(height * ratio))
    };
  }

  /**
   * 在给定尺寸下尽量用最高质量达标。
   * 返回 null 表示连最低画质都超出目标。
   */
  function encodeWithQuality(encoder, w, h, minQuality, target) {
    return encoder(w, h, 1).then(function (top) {
      if (top.size <= target) return { blob: top, quality: 100 };
      if (minQuality >= 100) return null;

      return encoder(w, h, minQuality / 100).then(function (low) {
        if (low.size > target) return null;
        var best = { blob: low, quality: minQuality };
        var lo = minQuality + 1;
        var hi = 99;

        function next() {
          if (lo > hi) return Promise.resolve(best);
          var mid = Math.floor((lo + hi) / 2);
          return encoder(w, h, mid / 100).then(function (blob) {
            if (blob.size <= target) {
              best = { blob: blob, quality: mid };
              lo = mid + 1;
            } else {
              hi = mid - 1;
            }
            return next();
          });
        }

        return next();
      });
    });
  }

  function compressBitmap(item, target, mime, minQuality, allowResize) {
    var encoder = makeEncoder(item, mime);
    var lossless = isLosslessMime(mime);
    var width = item.width;
    var height = item.height;
    var longSide = Math.max(width, height);

    function encodeBest(w, h) {
      if (!lossless) return encodeWithQuality(encoder, w, h, minQuality, target);
      return encoder(w, h, 1).then(function (blob) {
        if (blob.size > target) return null;
        return { blob: blob, quality: null };
      });
    }

    return encodeBest(width, height).then(function (found) {
      if (found) {
        return {
          blob: found.blob,
          quality: found.quality,
          width: width,
          height: height,
          lossless: lossless
        };
      }

      if (!allowResize) {
        throw new Error(lossless
          ? '原尺寸下 PNG 体积仍超出目标，可允许缩小尺寸'
          : '原尺寸下最低画质仍超出目标，可允许缩小尺寸');
      }

      if (longSide <= MIN_SIDE) throw new Error('目标大小过小，无法达到');

      var floorDims = dimensionsFor(width, height, MIN_SIDE);
      var minEncodeQuality = lossless ? 1 : minQuality / 100;
      return encoder(floorDims.w, floorDims.h, minEncodeQuality).then(function (floorBlob) {
        if (floorBlob.size > target) {
          throw new Error(lossless ? '目标大小过小，PNG 最小尺寸仍超出目标' : '目标大小过小，最小尺寸仍超出目标');
        }

        var low = MIN_SIDE;
        var high = longSide - 1;

        function next() {
          if (low >= high) return Promise.resolve(low);
          var mid = Math.ceil((low + high) / 2);
          var dims = dimensionsFor(width, height, mid);
          return encoder(dims.w, dims.h, minEncodeQuality).then(function (blob) {
            if (blob.size <= target) low = mid;
            else high = mid - 1;
            return next();
          });
        }

        return next().then(function (bestSide) {
          var dims = dimensionsFor(width, height, bestSide);
          return encodeBest(dims.w, dims.h).then(function (res) {
            if (!res) throw new Error('目标大小过小，无法达到');
            return {
              blob: res.blob,
              quality: res.quality,
              width: dims.w,
              height: dims.h,
              lossless: lossless
            };
          });
        });
      });
    });
  }

  function compressItem(item, options) {
    var wantMime = mimeForFormat(options.format);
    var originalMime = sourceMime(item);

    // 已达标且格式一致：直接保留原文件，不重新编码，画质没有任何损失
    if (originalMime === wantMime && item.file.size <= options.target) {
      return Promise.resolve({
        blob: item.file,
        mime: wantMime,
        quality: null,
        original: true,
        lossless: isLosslessMime(wantMime),
        width: item.width,
        height: item.height
      });
    }

    return compressBitmap(item, options.target, wantMime, options.minQuality, options.allowResize).then(function (res) {
      if (res.blob.size > options.target) throw new Error('压缩结果超出目标大小');
      res.mime = wantMime;
      res.original = false;
      res.lossless = isLosslessMime(wantMime);
      return res;
    });
  }

  /* ================================================================ 注册 */

  MT.registry.addTool({
    id: 'image-compress',
    name: '图片压缩',
    category: 'media',
    keywords: ['压缩', '图片', '照片', '体积', '大小', '缩小', 'jpg', 'jpeg', 'png', '无损', 'webp', '批量', 'compress', 'resize'],
    aliases: ['compress', 'image-compress', 'yasuotupian'],
    summary: '把图片批量压到指定大小（KB / MB），优先保留尺寸与最高画质，支持 JPG / PNG / WebP（PNG 无损）、多张打包 ZIP，全部在浏览器本地处理',
    render: function (root, ctx) {
      var mobile = MT.util.isMobile();
      // 不落盘：参数、图片与结果都只存在于当前标签页内存里（见 ADR-0003）
      var params = {};
      Object.keys(DEFAULTS).forEach(function (k) { params[k] = DEFAULTS[k]; });

      var items = [];
      var currentId = 0;
      var uid = 0;
      var busy = false;
      var destroyed = false;
      var webpSupported = true;
      var lastResults = [];
      var lastZipBlob = null;
      var lastZipName = '';
      var resultUrls = [];

      /* ---------------------------------------------------------------- 图片区 */

      var fileInput = el('input', { type: 'file', accept: 'image/*', multiple: true });
      fileInput.style.display = 'none';

      var dropzone = el('div', { class: 'ic-dropzone', role: 'button', tabindex: '0' }, [
        el('div', { class: 'ic-dropzone__title', text: '点击选择图片（可多张）' }),
        el('div', { class: 'ic-dropzone__hint', text: '支持 JPG / PNG / WebP / GIF / BMP（动图取第一帧）；桌面可拖入或 Ctrl+V 粘贴' })
      ]);

      var previewImg = el('img', { class: 'ic-preview', alt: '' });
      previewImg.style.display = 'none';
      var previewInfo = el('div', { class: 'ic-preview-info' });
      var previewWrap = el('div', { class: 'ic-preview-wrap' }, [previewImg, previewInfo]);
      previewWrap.style.display = 'none';

      var thumbs = el('div', { class: 'ic-thumbs' });
      thumbs.style.display = 'none';

      var imgMeta = el('span', { class: 'pane__meta', text: '0 张' });
      var addBtn = el('button', { type: 'button', class: 'pane__btn', title: '选择图片文件' }, '添加图片');

      var imgPane = el('section', { class: 'pane' }, [
        el('header', { class: 'pane__head' }, [
          el('h2', { class: 'pane__title', text: '图片' }),
          imgMeta,
          addBtn
        ]),
        el('div', { class: 'ic-images' }, [dropzone, fileInput, previewWrap, thumbs])
      ]);

      /* ---------------------------------------------------------------- 参数区 */

      var targetInput = el('input', {
        type: 'number',
        class: 'input ic-target-input',
        min: '1',
        step: 'any',
        inputmode: 'decimal'
      });

      var unitSelect = el('select', { class: 'select ic-unit-select' });
      [{ value: 'KB', label: 'KB' }, { value: 'MB', label: 'MB' }].forEach(function (u) {
        unitSelect.appendChild(el('option', { value: u.value, text: u.label }));
      });

      var presets = [];
      var presetWrap = el('div', { class: 'ic-presets' });
      TARGET_PRESETS.forEach(function (p) {
        var b = el('button', { type: 'button', class: 'ic-preset', text: p.label });
        b.addEventListener('click', function () {
          params.target = p.target;
          params.unit = p.unit;
          afterChange();
        });
        presetWrap.appendChild(b);
        presets.push({ btn: b, target: p.target, unit: p.unit });
      });

      var targetHint = el('div', { class: 'ic-hint' });
      var targetWrap = el('div', { class: 'ic-target-row' }, [targetInput, unitSelect]);
      var targetGroup = el('div', { class: 'ic-group' }, [
        el('div', { class: 'ic-group__title', text: '目标大小' }),
        row('单张上限', [targetWrap, targetHint]),
        presetWrap
      ]);

      var segControls = [];

      function makeSeg(key, options) {
        var nodes = [];
        var wrap = el('div', { class: 'seg' });
        options.forEach(function (opt) {
          var b = el('button', { type: 'button', class: 'seg__btn', text: opt.label, dataset: { value: opt.value } });
          b.addEventListener('click', function () {
            params[key] = opt.value;
            afterChange();
          });
          wrap.appendChild(b);
          nodes.push({ btn: b, value: opt.value });
        });
        segControls.push({ key: key, nodes: nodes });
        return wrap;
      }

      var sliderControls = [];

      function makeSlider(key, opts) {
        var range = el('input', {
          type: 'range',
          class: 'ic-range',
          min: opts.min,
          max: opts.max,
          step: opts.step
        });
        var num = el('input', {
          type: 'number',
          class: 'input ic-num',
          min: opts.min,
          max: opts.max,
          step: opts.step
        });

        function fromInput(v, source) {
          var n = parseFloat(v);
          if (!isFinite(n)) return;
          n = clamp(Math.round(n), opts.min, opts.max);
          params[key] = n;
          if (source !== 'range') range.value = n;
          if (source !== 'num') num.value = n;
          afterChange();
        }

        range.addEventListener('input', function () { fromInput(range.value, 'range'); });
        num.addEventListener('input', function () {
          if (num.value === '' || num.value === '-') return;
          fromInput(num.value, 'num');
        });
        num.addEventListener('blur', function () { syncControls(); });

        var wrap = el('div', { class: 'ic-slider' }, [
          range,
          num,
          opts.unit ? el('span', { class: 'ic-unit', text: opts.unit }) : null
        ]);
        sliderControls.push({ key: key, range: range, num: num });
        return wrap;
      }

      function row(labelText, content) {
        return el('div', { class: 'ic-row' }, [
          el('span', { class: 'ic-label', text: labelText }),
          el('div', { class: 'ic-field' }, content)
        ]);
      }

      var formatSeg = makeSeg('format', [
        { value: 'jpeg', label: 'JPG' },
        { value: 'png', label: 'PNG' },
        { value: 'webp', label: 'WebP' }
      ]);
      var formatHint = el('div', {
        class: 'ic-hint',
        text: 'JPG 兼容性最好，透明区域填白；PNG 无损、保留透明，文件通常更大；WebP 同画质体积更小，支持透明。'
      });
      var qualitySlider = makeSlider('minQuality', { min: 20, max: 100, step: 1, unit: '%' });
      var qualityRow = row('最低画质', [qualitySlider]);

      var allowResize = el('input', { type: 'checkbox' });
      var allowResizeText = el('span', { text: '最低画质仍超标时，允许等比缩小尺寸' });
      var allowResizeLabel = el('label', { class: 'ic-check' }, [
        allowResize,
        allowResizeText
      ]);
      allowResize.addEventListener('change', function () {
        params.allowResize = allowResize.checked;
        afterChange();
      });

      var strategyHint = el('div', { class: 'ic-hint' });
      var qualityGroup = el('div', { class: 'ic-group' }, [
        el('div', { class: 'ic-group__title', text: '画质策略' }),
        row('输出格式', [formatSeg, formatHint]),
        qualityRow,
        row('缩小尺寸', [allowResizeLabel]),
        strategyHint
      ]);

      var suffixInput = el('input', {
        type: 'text',
        class: 'input ic-suffix',
        maxlength: '40',
        placeholder: '_压缩'
      });
      suffixInput.addEventListener('input', function () {
        params.suffix = suffixInput.value.slice(0, 40);
        afterChange();
      });

      var outputGroup = el('div', { class: 'ic-group' }, [
        el('div', { class: 'ic-group__title', text: '输出' }),
        row('文件名后缀', [suffixInput]),
        el('div', { class: 'ic-hint', text: '已达标且格式一致的原图会直接保留，不重新编码；重新编码的图片会去掉 EXIF / GPS 等元数据。' })
      ]);

      var paramsPane = el('section', { class: 'pane' }, [
        el('header', { class: 'pane__head' }, [
          el('h2', { class: 'pane__title', text: '压缩设置' })
        ]),
        el('div', { class: 'ic-params' }, [targetGroup, qualityGroup, outputGroup])
      ]);

      /* ---------------------------------------------------------------- 结果区与工具栏 */

      var resultsList = el('div', { class: 'ic-results-list' });
      var resultsMeta = el('span', { class: 'pane__meta' });
      var zipBtn = el('button', { type: 'button', class: 'pane__btn', title: '重新下载 ZIP 压缩包' }, '打包下载 ZIP');
      zipBtn.style.display = 'none';

      var resultsPane = el('section', { class: 'pane' }, [
        el('header', { class: 'pane__head' }, [
          el('h2', { class: 'pane__title', text: '压缩结果' }),
          resultsMeta,
          zipBtn
        ]),
        el('div', { class: 'ic-results-body' }, [resultsList])
      ]);
      resultsPane.style.display = 'none';

      var status = el('div', { class: 'status' });

      var compressBtn = ui.btn(mobile ? '开始压缩' : '压缩并下载', function () { generate(); }, {
        primary: true,
        title: mobile ? '把每张图片压到目标大小，结果可在下方逐张下载' : '把每张图片压到目标大小并下载'
      });
      var resetBtn = ui.btn('恢复默认', function () {
        params.target = DEFAULTS.target;
        params.unit = DEFAULTS.unit;
        params.format = DEFAULTS.format;
        params.minQuality = DEFAULTS.minQuality;
        params.allowResize = DEFAULTS.allowResize;
        params.suffix = DEFAULTS.suffix;
        syncControls();
        ctx.toast('已恢复默认参数');
      }, { title: '恢复默认压缩设置' });
      var clearBtn = ui.btn('清空图片', function () {
        if (busy) {
          ctx.toast('正在压缩，请稍候', 'err');
          return;
        }
        items.slice().forEach(function (it) { removeItem(it); });
      }, { title: '移除所有已添加的图片' });

      var toolbar = el('div', { class: 'toolbar' }, [
        el('div', { class: 'toolbar__options' }, [
          el('span', {
            class: 'option option__label',
            text: '图片只在本机浏览器处理，不上传；每张图片都压到设定上限以内，压缩过程不会保存到本地'
          })
        ]),
        el('div', { class: 'toolbar__actions' }, [resetBtn, clearBtn, compressBtn])
      ]);

      root.appendChild(toolbar);
      root.appendChild(el('div', { class: 'split ic-split' }, [imgPane, paramsPane]));
      root.appendChild(resultsPane);
      root.appendChild(status);

      /* ---------------------------------------------------------------- 参数同步 */

      function isPresetActive(p) {
        return Math.abs(Number(params.target) - p.target) < 1e-9 && params.unit === p.unit;
      }

      function syncControls() {
        if (document.activeElement !== targetInput) targetInput.value = params.target;
        unitSelect.value = params.unit;

        presets.forEach(function (p) {
          p.btn.classList.toggle('is-active', isPresetActive(p));
        });

        segControls.forEach(function (sc) {
          sc.nodes.forEach(function (n) {
            n.btn.classList.toggle('is-active', n.value === params[sc.key]);
            if (sc.key === 'format' && n.value === 'webp') {
              n.btn.disabled = !webpSupported;
              n.btn.title = webpSupported ? '' : '当前浏览器不支持 WebP 编码';
            }
          });
        });

        sliderControls.forEach(function (sc) {
          var val = params[sc.key];
          if (document.activeElement !== sc.range) sc.range.value = val;
          if (document.activeElement !== sc.num) sc.num.value = val;
        });

        allowResize.checked = !!params.allowResize;
        var lossless = isLosslessMime(mimeForFormat(params.format));
        qualityRow.style.display = lossless ? 'none' : '';
        allowResizeText.textContent = lossless
          ? '原尺寸仍超标时，允许等比缩小尺寸'
          : '最低画质仍超标时，允许等比缩小尺寸';

        if (document.activeElement !== suffixInput) suffixInput.value = params.suffix;

        var bytes = targetBytes(params);
        targetHint.textContent = bytes > 0
          ? '每张输出 ≤ ' + fmtSize(bytes) + '（1 KB = 1024 字节）'
          : '请输入大于 0 的目标大小';

        if (lossless) {
          strategyHint.textContent = params.allowResize
            ? 'PNG 无损，不提供画质调节；原尺寸超标时等比缩小长边（最小 ' + MIN_SIDE + ' px）直到达标，仍超标则失败。'
            : 'PNG 无损，不提供画质调节；不缩小尺寸，原尺寸仍超标时会失败。';
        } else if (params.minQuality >= 100) {
          strategyHint.textContent = params.allowResize
            ? '最低画质为 100%，只能通过等比缩小尺寸来减小体积（最小长边 ' + MIN_SIDE + ' px）；仍超标则失败。'
            : '最低画质为 100%，且不允许缩小尺寸，只会在已经达标时成功。';
        } else if (params.allowResize) {
          strategyHint.textContent = '原尺寸下从最高画质向下找最高达标质量；当最低画质 ' + params.minQuality + '% 仍超标时，等比缩小长边（最小 ' + MIN_SIDE + ' px）再找最高质量。';
        } else {
          strategyHint.textContent = '只调整画质（不低于 ' + params.minQuality + '%），不改变尺寸；最低画质仍超标时会失败。';
        }
      }

      function afterChange() {
        syncControls();
      }

      targetInput.addEventListener('input', function () {
        if (targetInput.value === '') return;
        var n = parseFloat(targetInput.value);
        if (!isFinite(n) || n <= 0) return;
        params.target = n;
        afterChange();
      });
      targetInput.addEventListener('blur', function () { syncControls(); });

      unitSelect.addEventListener('change', function () {
        params.unit = unitSelect.value === 'MB' ? 'MB' : 'KB';
        afterChange();
      });

      /* ---------------------------------------------------------------- 图片输入 */

      dropzone.addEventListener('click', function () {
        if (busy) {
          ctx.toast('正在压缩，请稍候', 'err');
          return;
        }
        fileInput.click();
      });
      dropzone.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          dropzone.click();
        }
      });
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files.length) addFiles(fileInput.files);
        fileInput.value = '';
      });
      addBtn.addEventListener('click', function () {
        if (busy) {
          ctx.toast('正在压缩，请稍候', 'err');
          return;
        }
        fileInput.click();
      });

      function isFileDrag(event) {
        var dt = event.dataTransfer;
        if (!dt || !dt.types) return false;
        for (var i = 0; i < dt.types.length; i++) {
          if (dt.types[i] === 'Files') return true;
        }
        return false;
      }

      imgPane.addEventListener('dragover', function (event) {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        dropzone.classList.add('is-drag');
      });
      imgPane.addEventListener('dragleave', function (event) {
        if (!imgPane.contains(event.relatedTarget)) dropzone.classList.remove('is-drag');
      });
      imgPane.addEventListener('drop', function (event) {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        dropzone.classList.remove('is-drag');
        if (event.dataTransfer.files && event.dataTransfer.files.length) addFiles(event.dataTransfer.files);
      });

      function onPaste(event) {
        var cd = event.clipboardData;
        if (!cd) return;
        var files = [];
        if (cd.files && cd.files.length) {
          for (var i = 0; i < cd.files.length; i++) files.push(cd.files[i]);
        } else if (cd.items) {
          for (var j = 0; j < cd.items.length; j++) {
            var it = cd.items[j];
            if (it.kind === 'file') {
              var f = it.getAsFile();
              if (f) files.push(f);
            }
          }
        }
        files = files.filter(function (f) { return /^image\//.test(f.type); });
        if (!files.length) return;
        event.preventDefault();
        addFiles(files);
      }
      document.addEventListener('paste', onPaste);

      /* ---------------------------------------------------------------- 图片加载 */

      function revokeItem(item) {
        if (item.url) {
          try { URL.revokeObjectURL(item.url); } catch (e) { /* ignore */ }
          item.url = null;
        }
        if (item.bitmap && typeof item.bitmap.close === 'function') {
          try { item.bitmap.close(); } catch (e) { /* ignore */ }
        }
        item.bitmap = null;
      }

      function loadItemBitmap(file) {
        return new Promise(function (resolve, reject) {
          var url = URL.createObjectURL(file);

          function viaImg() {
            var img = new Image();
            img.onload = function () {
              resolve({
                bitmap: img,
                width: img.naturalWidth || img.width,
                height: img.naturalHeight || img.height,
                url: url
              });
            };
            img.onerror = function () {
              try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
              reject(new Error('无法解码图片'));
            };
            img.src = url;
          }

          if (window.createImageBitmap) {
            createImageBitmap(file).then(function (bmp) {
              resolve({ bitmap: bmp, width: bmp.width, height: bmp.height, url: url });
            }).catch(function () { viaImg(); });
          } else {
            viaImg();
          }
        });
      }

      function addFiles(fileList) {
        if (busy) {
          ctx.toast('正在压缩，请稍候', 'err');
          return;
        }
        var files = Array.prototype.slice.call(fileList || []);
        var images = files.filter(function (f) {
          return /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name || '');
        });
        var problems = [];
        if (mobile) {
          var accepted = [];
          var remaining = Math.max(0, MOBILE_MAX_FILES - items.length);
          var tooBig = 0;
          var overflow = 0;
          images.forEach(function (file) {
            if (file.size > MOBILE_MAX_FILE_BYTES) { tooBig++; return; }
            if (accepted.length >= remaining) { overflow++; return; }
            accepted.push(file);
          });
          if (tooBig) problems.push(tooBig + ' 张超过 25 MB，手机端已跳过');
          if (overflow) problems.push('手机端一次最多处理 ' + MOBILE_MAX_FILES + ' 张，已跳过 ' + overflow + ' 张');
          images = accepted;
        }
        if (!images.length) {
          if (problems.length) ctx.toast(problems.join('；'), 'err');
          else if (files.length) ctx.toast('没有可用的图片文件', 'err');
          return;
        }
        if (problems.length) ctx.toast(problems.join('；'), 'err');

        var added = [];
        images.forEach(function (file) {
          var item = {
            id: ++uid,
            file: file,
            name: baseName(file.name),
            ext: extOf(file.name),
            url: null,
            bitmap: null,
            width: 0,
            height: 0,
            loading: true
          };
          items.push(item);
          added.push(item);
          currentId = item.id;
        });

        renderThumbs();
        updatePreviewInfo();
        setStatus('已添加 ' + added.length + ' 张图片');

        function loadOne(item) {
          return loadItemBitmap(item.file).then(function (res) {
            if (destroyed || items.indexOf(item) < 0) {
              if (res.url) { try { URL.revokeObjectURL(res.url); } catch (e) { /* ignore */ } }
              if (res.bitmap && typeof res.bitmap.close === 'function') {
                try { res.bitmap.close(); } catch (e) { /* ignore */ }
              }
              return;
            }
            if (mobile && res.width * res.height > MOBILE_MAX_PIXELS) {
              try { URL.revokeObjectURL(res.url); } catch (e) { /* ignore */ }
              if (res.bitmap && typeof res.bitmap.close === 'function') {
                try { res.bitmap.close(); } catch (e) { /* ignore */ }
              }
              var bigIdx = items.indexOf(item);
              if (bigIdx >= 0) items.splice(bigIdx, 1);
              if (currentId === item.id) currentId = items.length ? items[items.length - 1].id : 0;
              renderThumbs();
              updatePreviewInfo();
              ctx.toast(item.file.name + ' 像素过大（' + Math.round(res.width * res.height / 1e6) +
                ' MP），手机端最多 24 MP，请先缩小', 'err');
              return;
            }
            item.bitmap = res.bitmap;
            item.width = res.width;
            item.height = res.height;
            item.url = res.url;
            item.loading = false;
            renderThumbs();
            updatePreviewInfo();
          }).catch(function () {
            if (destroyed) return;
            var idx = items.indexOf(item);
            if (idx >= 0) {
              items.splice(idx, 1);
              if (currentId === item.id) {
                currentId = items.length ? items[Math.min(idx, items.length - 1)].id : 0;
              }
              revokeItem(item);
              renderThumbs();
              updatePreviewInfo();
            }
            ctx.toast((item.file && item.file.name ? item.file.name : '图片') + ' 无法解码（浏览器不支持该格式）', 'err');
          });
        }

        if (mobile) {
          // 手机端一次只解码一张，降低峰值内存
          var loadChain = Promise.resolve();
          added.forEach(function (item) {
            loadChain = loadChain.then(function () { return loadOne(item); });
          });
        } else {
          added.forEach(loadOne);
        }
      }

      function currentItem() {
        for (var i = 0; i < items.length; i++) {
          if (items[i].id === currentId) return items[i];
        }
        return null;
      }

      function removeItem(item) {
        if (busy) {
          ctx.toast('正在压缩，请稍候', 'err');
          return;
        }
        var idx = items.indexOf(item);
        if (idx < 0) return;
        items.splice(idx, 1);
        revokeItem(item);
        if (currentId === item.id) {
          currentId = items.length ? items[Math.min(idx, items.length - 1)].id : 0;
        }
        renderThumbs();
        updatePreviewInfo();
      }

      function renderThumbs() {
        thumbs.innerHTML = '';
        if (!items.length) {
          thumbs.style.display = 'none';
          return;
        }
        thumbs.style.display = '';
        items.forEach(function (item) {
          var active = item.id === currentId;
          var wrap = el('div', {
            class: 'ic-thumb' + (active ? ' is-active' : ''),
            title: item.name + (item.loading ? '（读取中…）' : '')
          });
          if (item.url) {
            wrap.appendChild(el('img', { src: item.url, alt: item.name }));
          } else {
            wrap.appendChild(el('span', { class: 'ic-thumb__loading', text: '…' }));
          }
          var rm = el('button', { type: 'button', class: 'ic-thumb__x', title: '移除这张图片', 'aria-label': '移除' }, '×');
          rm.addEventListener('click', function (ev) {
            ev.stopPropagation();
            removeItem(item);
          });
          wrap.appendChild(rm);
          wrap.addEventListener('click', function () {
            if (currentId === item.id) return;
            currentId = item.id;
            renderThumbs();
            updatePreviewInfo();
          });
          thumbs.appendChild(wrap);
        });
      }

      function updatePreviewInfo() {
        imgMeta.textContent = items.length ? items.length + ' 张' : '0 张';
        var item = currentItem();
        if (!item) {
          previewInfo.textContent = '';
          previewWrap.style.display = 'none';
          return;
        }
        previewWrap.style.display = '';
        if (!item.bitmap) {
          previewImg.style.display = 'none';
          previewInfo.textContent = item.loading ? '正在读取 ' + item.name + '…' : '';
          return;
        }
        previewImg.style.display = '';
        previewImg.src = item.url;
        previewImg.alt = item.name;
        previewInfo.textContent = item.name + ' · ' + item.width + '×' + item.height + ' · ' + fmtSize(item.file.size) +
          ' · ' + mimeLabel(sourceMime(item));
      }

      /* ---------------------------------------------------------------- 结果与导出 */

      function clearResults() {
        resultUrls.forEach(function (u) {
          try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ }
        });
        resultUrls = [];
        lastResults = [];
        lastZipBlob = null;
        lastZipName = '';
        resultsList.innerHTML = '';
        resultsMeta.textContent = '';
        zipBtn.style.display = 'none';
        resultsPane.style.display = 'none';
      }

      function renderResults() {
        if (!lastResults.length) {
          resultsPane.style.display = 'none';
          return;
        }
        resultsPane.style.display = '';
        resultsList.innerHTML = '';
        var okCount = 0;
        var failCount = 0;

        lastResults.forEach(function (r) {
          if (r.ok) okCount++; else failCount++;
          if (r.ok) {
            var dl = el('button', { type: 'button', class: 'pane__btn', title: '下载这张图片' }, '下载');
            dl.addEventListener('click', function () { downloadBlob(r.blob, r.filename); });

            var detail = [];
            if (r.original) {
              detail.push('原图已达标 · 未重新编码');
            } else {
              if (r.width !== r.origWidth || r.height !== r.origHeight) {
                detail.push(r.origWidth + '×' + r.origHeight + ' → ' + r.width + '×' + r.height);
              } else {
                detail.push(r.width + '×' + r.height);
              }
              if (r.lossless) detail.push('无损');
              else detail.push('画质 ' + r.quality + '%');
              detail.push(mimeLabel(r.mime));
            }
            detail.push(fmtSize(r.origSize) + ' → ' + fmtSize(r.size) + ' · ' + sizeChangeText(r.origSize, r.size));

            resultsList.appendChild(el('div', { class: 'ic-result' }, [
              el('img', { class: 'ic-result__thumb', src: r.url, alt: '' }),
              el('div', { class: 'ic-result__main' }, [
                el('span', { class: 'ic-result__name', text: r.filename, title: r.filename }),
                el('span', { class: 'ic-result__meta', text: detail.join(' · ') })
              ]),
              dl
            ]));
          } else {
            resultsList.appendChild(el('div', { class: 'ic-result ic-result--err' }, [
              el('div', { class: 'ic-result__main' }, [
                el('span', { class: 'ic-result__name', text: r.name, title: r.name }),
                el('span', { class: 'ic-result__err', text: r.error || '压缩失败' })
              ])
            ]));
          }
        });

        resultsMeta.textContent = okCount + ' 张成功' + (failCount ? ' · ' + failCount + ' 张失败' : '');
      }

      function setStatus(message, kind) {
        status.textContent = message || '';
        status.className = 'status' + (kind ? ' status--' + kind : '');
      }

      function generate() {
        if (busy) return;

        if (!items.length) {
          ctx.toast('请先添加图片', 'err');
          return;
        }
        if (items.some(function (it) { return it.loading; })) {
          ctx.toast('图片还在读取中，请稍候', 'err');
          return;
        }
        if (!items.some(function (it) { return it.bitmap; })) {
          ctx.toast('没有可用的图片', 'err');
          return;
        }

        if (params.format === 'webp' && !webpSupported) {
          ctx.toast('当前浏览器不支持 WebP 编码', 'err');
          return;
        }

        var target = targetBytes(params);
        if (!(target > 0)) {
          ctx.toast('目标大小必须大于 0', 'err');
          return;
        }
        if (target > MAX_TARGET_BYTES) {
          ctx.toast('目标大小过大（最多 10 GB）', 'err');
          return;
        }

        // 一次批量压缩使用固定的设置，避免处理中途改参数导致前后不一致
        var options = {
          target: target,
          format: params.format,
          minQuality: clamp(Math.round(params.minQuality), 20, 100),
          allowResize: !!params.allowResize,
          suffix: params.suffix || ''
        };

        busy = true;
        compressBtn.disabled = true;
        clearResults();

        var queue = items.slice();
        var stamp = timestampName();
        var usedNames = {};
        var results = [];
        var okCount = 0;
        var failCount = 0;
        var idx = 0;

        function end() {
          if (destroyed) return;
          busy = false;
          compressBtn.disabled = false;
        }

        function finish() {
          var okList = results.filter(function (r) { return r.ok; });
          var failText = failCount ? '，' + failCount + ' 张失败' : '';

          if (!okList.length) {
            setStatus('压缩失败：' + failCount + ' 张图片均未成功', 'err');
            end();
            return;
          }

          if (mobile) {
            setStatus('压缩完成：' + okCount + ' 张成功' + failText + '，点每张右侧「下载」保存到手机', failCount ? 'warn' : 'ok');
            end();
            return;
          }

          if (results.length === 1) {
            downloadBlob(okList[0].blob, okList[0].filename);
            setStatus('压缩完成：' + okList[0].filename + '（' + fmtSize(okList[0].size) + '），已开始下载', 'ok');
            end();
            return;
          }

          lastZipName = '压缩输出_' + stamp + '.zip';
          setStatus('压缩完成：' + okCount + ' 张成功' + failText + '，正在打包 ZIP…', failCount ? 'warn' : 'ok');
          makeZipBlob(okList.map(function (r) { return { name: r.filename, blob: r.blob }; })).then(function (zip) {
            if (destroyed) return;
            lastZipBlob = zip;
            zipBtn.style.display = '';
            zipBtn.title = '重新下载 ' + lastZipName;
            downloadBlob(zip, lastZipName);
            setStatus('压缩完成：' + okCount + ' 张成功' + failText + '，已下载 ZIP（共 ' + okList.length + ' 张）', failCount ? 'warn' : 'ok');
            end();
          }).catch(function (err) {
            if (destroyed) return;
            setStatus('压缩完成，但 ZIP 打包失败：' + ((err && err.message) || err), 'err');
            end();
          });
        }

        function step() {
          if (destroyed) {
            busy = false;
            return;
          }
          if (idx >= queue.length) {
            finish();
            return;
          }
          var item = queue[idx++];
          setStatus('正在压缩 ' + idx + ' / ' + queue.length + '：' + item.name);

          compressItem(item, options).then(function (res) {
            if (destroyed) return;
            var url = URL.createObjectURL(res.blob);
            resultUrls.push(url);
            results.push({
              ok: true,
              id: item.id,
              name: item.file.name,
              filename: uniqueName(item.name + options.suffix + extensionForMime(res.mime), usedNames),
              blob: res.blob,
              url: url,
              mime: res.mime,
              size: res.blob.size,
              origSize: item.file.size,
              origWidth: item.width,
              origHeight: item.height,
              width: res.width,
              height: res.height,
              quality: res.quality,
              original: res.original,
              lossless: res.lossless
            });
            okCount++;
          }).catch(function (err) {
            failCount++;
            results.push({
              ok: false,
              name: item.file.name,
              error: (err && err.message) || '压缩失败'
            });
          }).then(function () {
            if (destroyed) {
              busy = false;
              return;
            }
            lastResults = results.slice();
            renderResults();
            setTimeout(step, 0);
          });
        }

        step();
      }

      zipBtn.addEventListener('click', function () {
        if (lastZipBlob) downloadBlob(lastZipBlob, lastZipName);
      });

      /* ---------------------------------------------------------------- 初始化 */

      syncControls();
      renderThumbs();
      updatePreviewInfo();
      setStatus('图片只在本机浏览器内存中处理，不上传、不保存；刷新或关闭页面即清空。');

      supportsWebp().then(function (ok) {
        if (destroyed) return;
        webpSupported = ok;
        if (!ok && params.format === 'webp') {
          params.format = 'jpeg';
          ctx.toast('当前浏览器不支持 WebP 编码，已切换为 JPG', 'err');
        }
        syncControls();
      });

      return function cleanup() {
        destroyed = true;
        document.removeEventListener('paste', onPaste);
        items.slice().forEach(function (it) { revokeItem(it); });
        items = [];
        clearResults();
        fileInput.value = '';
      };
    }
  });
})(window.MT);
