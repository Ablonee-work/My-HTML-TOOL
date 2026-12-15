/* 我的工具 —— 图片加水印
 * 纯浏览器本地处理：Canvas 重绘 + 重新编码，导出自动去掉 EXIF/GPS/XMP 等元数据。 */
(function (MT) {
  'use strict';

  var el = MT.util.el;
  var ui = MT.ui;

  var FONT_FAMILY_UPLOAD = 'MTWatermarkFont';
  var PREVIEW_MAX = 1400;
  var MOBILE_MAX_FILES = 9;
  var MOBILE_MAX_FILE_BYTES = 25 * 1024 * 1024;
  var MOBILE_MAX_PIXELS = 24 * 1000 * 1000;

  var SYSTEM_FONTS = [
    { id: 'auto', label: '自动（微软雅黑 → 黑体 → 苹方 → sans-serif）', css: '"Microsoft YaHei", "PingFang SC", "SimHei", "Heiti SC", "Noto Sans CJK SC", sans-serif' },
    { id: 'yahei', label: '微软雅黑', css: '"Microsoft YaHei", "PingFang SC", sans-serif' },
    { id: 'simhei', label: '黑体', css: '"SimHei", "Heiti SC", "STHeiti", sans-serif' },
    { id: 'simsun', label: '宋体', css: '"SimSun", "Songti SC", "STSong", serif' },
    { id: 'dengxian', label: '等线', css: '"DengXian", "Microsoft YaHei", sans-serif' },
    { id: 'kaiti', label: '楷体', css: '"KaiTi", "Kaiti SC", "STKaiti", serif' },
    { id: 'arial', label: 'Arial', css: 'Arial, Helvetica, sans-serif' }
  ];

  var DEFAULTS = {
    text: '仅供办理业务使用 他用无效 {date}',
    style: 'tile',
    angle: 30,
    opacity: 28,
    gap: 2.8,
    fontSize: 0,
    font: 'auto',
    colorMode: 'auto',
    color: '#1a1a1a',
    strokeMode: 'auto',
    strokeColor: '#ffffff',
    strokeWidth: 1,
    format: 'same',
    quality: 92,
    maxSide: 0,
    suffix: '_水印'
  };

  var MAX_SIDE_PRESETS = [0, 800, 1200, 1600, 2000];

  /* ================================================================ 通用小工具 */

  function clamp(v, min, max) {
    v = Number(v);
    if (!isFinite(v)) return min;
    return v < min ? min : v > max ? max : v;
  }

  function clamp01(v) { return clamp(v, 0, 1); }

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
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function findFont(id) {
    for (var i = 0; i < SYSTEM_FONTS.length; i++) {
      if (SYSTEM_FONTS[i].id === id) return SYSTEM_FONTS[i];
    }
    return null;
  }

  function fontCssFor(fontId, uploadedFace) {
    if (fontId === 'upload' && uploadedFace) {
      return '"' + FONT_FAMILY_UPLOAD + '", "Microsoft YaHei", sans-serif';
    }
    var f = findFont(fontId);
    return (f || SYSTEM_FONTS[0]).css;
  }

  function hexToRgb(hex) {
    var h = String(hex || '').replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return [255, 255, 255];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function cssColor(rgb) { return 'rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')'; }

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

  /* ================================================================ 文本与字号 */

  function templateText(text, name, date) {
    var d = date || new Date();
    var dateStr = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    var timeStr = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return String(text == null ? '' : text)
      .replace(/\{date\}/g, dateStr)
      .replace(/\{time\}/g, timeStr)
      .replace(/\{name\}/g, name || '');
  }

  function textLines(text, name, date) {
    var lines = templateText(text, name, date)
      .replace(/\\n/g, '\n')
      .split('\n')
      .map(function (s) { return s.trim(); })
      .filter(function (s, i, arr) { return s.length > 0 || arr.length === 1; });
    return lines.length ? lines : [''];
  }

  var measureCtx = null;

  function getMeasureCtx() {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    return measureCtx;
  }

  function measureLines(lines, px, css) {
    var c = getMeasureCtx();
    c.font = px + 'px ' + css;
    var width = 0;
    for (var i = 0; i < lines.length; i++) {
      var w = c.measureText(lines[i] || ' ').width;
      if (w > width) width = w;
    }
    var lineStep = Math.max(1, Math.round(px * 1.3));
    return { width: Math.max(1, width), height: lineStep * lines.length, lineStep: lineStep };
  }

  function autoTilePx(lines, W, H, css) {
    var px = Math.max(14, Math.round(Math.min(W, H) / 14));
    var limit = W * 0.98;
    for (var guard = 0; guard < 40; guard++) {
      if (measureLines(lines, px, css).width <= limit) return px;
      px = Math.max(10, Math.round(px * 0.92));
    }
    return px;
  }

  function fitCenterPx(lines, W, css, basePx) {
    var px = Math.max(10, Math.round(basePx));
    var limit = W * 0.86;
    for (var guard = 0; guard < 40; guard++) {
      if (measureLines(lines, px, css).width <= limit) return px;
      px = Math.max(8, Math.round(px * 0.9));
    }
    return px;
  }

  /* ================================================================ 布局计算 */

  function outputSize(w, h, maxSide) {
    if (!maxSide || maxSide <= 0) return { w: w, h: h };
    var m = Math.max(w, h);
    if (m <= maxSide) return { w: w, h: h };
    var k = maxSide / m;
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  }

  function computeLayout(params, ow, oh, luma, name, uploadedFace) {
    var lines = textLines(params.text, name);
    var css = fontCssFor(params.font, uploadedFace);
    var opacity = clamp01(params.opacity / 100);
    var style = params.style;

    var lightBg = (luma == null ? 0.5 : luma) >= 0.72;
    var fillAuto = params.colorMode !== 'custom';
    var strokeAuto = params.strokeMode !== 'custom';
    var fillHex = fillAuto ? (lightBg ? '#1a1a1a' : '#ffffff') : params.color;
    var strokeHex = strokeAuto ? (lightBg ? '#ffffff' : '#1a1a1a') : params.strokeColor;
    var strokeBoost = 1.9;
    if (fillAuto || strokeAuto) strokeBoost = lightBg ? 1.15 : 1.9;

    var layout = {
      lines: lines,
      css: css,
      style: style,
      angle: params.angle,
      fill: cssColor(hexToRgb(fillHex)),
      stroke: cssColor(hexToRgb(strokeHex)),
      mainPx: 0,
      tile: null,
      center: null
    };

    if (style === 'tile' || style === 'both') {
      var px = params.fontSize > 0 ? params.fontSize : autoTilePx(lines, ow, oh, css);
      layout.tile = {
        px: px,
        gapX: Math.max(6, Math.round(px * params.gap)),
        gapY: Math.max(6, Math.round(px * params.gap * 0.9)),
        fillAlpha: opacity,
        strokeAlpha: clamp01(opacity * strokeBoost),
        lineWidth: Math.max(0, params.strokeWidth) * 2
      };
      layout.mainPx = px;
    }

    if (style === 'center' || style === 'both') {
      var basePx = params.fontSize > 0
        ? params.fontSize
        : Math.min(ow, oh) * (style === 'both' ? 0.11 : 0.12);
      var cpx = fitCenterPx(lines, ow, css, basePx);
      var aFill = style === 'both' ? clamp01(opacity * 1.25) : clamp01(Math.max(opacity * 1.4, 0.35));
      layout.center = {
        px: cpx,
        fillAlpha: aFill,
        strokeAlpha: clamp01(aFill * 1.7),
        lineWidth: Math.max(0, params.strokeWidth) * 4
      };
      if (!layout.tile) layout.mainPx = cpx;
    }

    return layout;
  }

  /* ================================================================ 绘制 */

  function paintLines(ctx, lines, px, css, centerX, topY, lineStep, aFill, aStroke, strokeStyle, fillStyle, lineWidth) {
    ctx.font = px + 'px ' + css;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (var i = 0; i < lines.length; i++) {
      var text = lines[i] || ' ';
      var y = topY + (i + 0.5) * lineStep;
      if (lineWidth > 0 && aStroke > 0) {
        ctx.globalAlpha = aStroke;
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.strokeText(text, centerX, y);
      }
      if (aFill > 0) {
        ctx.globalAlpha = aFill;
        ctx.fillStyle = fillStyle;
        ctx.fillText(text, centerX, y);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawTile(ctx, layout, W, H) {
    var t = layout.tile;
    var m = measureLines(layout.lines, t.px, layout.css);
    var cellW = m.width + t.gapX;
    var cellH = m.height + t.gapY;
    var cx = W / 2;
    var cy = H / 2;
    var ang = (-layout.angle * Math.PI) / 180;
    var diag = Math.ceil(Math.sqrt(W * W + H * H) / 2) + Math.max(cellW, cellH) + 1;
    var colStart = Math.floor((cx - diag) / cellW);
    var colEnd = Math.ceil((cx + diag) / cellW);
    var rowStart = Math.floor((cy - diag) / cellH);
    var rowEnd = Math.ceil((cy + diag) / cellH);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    for (var r = rowStart; r <= rowEnd; r++) {
      for (var c = colStart; c <= colEnd; c++) {
        var u = c * cellW - cx;
        var v = r * cellH - cy;
        paintLines(ctx, layout.lines, t.px, layout.css, u + m.width / 2, v, m.lineStep,
          t.fillAlpha, t.strokeAlpha, layout.stroke, layout.fill, t.lineWidth);
      }
    }
    ctx.restore();
  }

  function drawCenter(ctx, layout, W, H) {
    var c = layout.center;
    var m = measureLines(layout.lines, c.px, layout.css);
    var left = Math.round((W - m.width) / 2);
    var top = Math.round((H - m.height) / 2);
    paintLines(ctx, layout.lines, c.px, layout.css, left + m.width / 2, top, m.lineStep,
      c.fillAlpha, c.strokeAlpha, layout.stroke, layout.fill, c.lineWidth);
  }

  function paintOverlay(ctx, layout, ow, oh, scale) {
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    if (layout.center) drawCenter(ctx, layout, ow, oh);
    if (layout.tile) drawTile(ctx, layout, ow, oh);
    ctx.restore();
  }

  function computeLuma(src, w, h) {
    var maxDim = 256;
    var k = Math.min(1, maxDim / Math.max(w, h));
    var sw = Math.max(1, Math.round(w * k));
    var sh = Math.max(1, Math.round(h * k));
    var c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    var x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, sw, sh);
    x.drawImage(src, 0, 0, sw, sh);
    var data = x.getImageData(0, 0, sw, sh).data;
    var step = Math.max(1, Math.floor(Math.sqrt((sw * sh) / 20000)));
    var sum = 0;
    var n = 0;
    for (var y = 0; y < sh; y += step) {
      for (var xx = 0; xx < sw; xx += step) {
        var i = (y * sw + xx) * 4;
        sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        n++;
      }
    }
    return n ? sum / n : 0.5;
  }

  /* ================================================================ ZIP（store，无压缩） */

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

  /* ================================================================ 参数持久化 */

  function sanitizeParams(raw) {
    var p = {};
    Object.keys(DEFAULTS).forEach(function (k) { p[k] = DEFAULTS[k]; });
    if (!raw || typeof raw !== 'object') return p;

    if (typeof raw.text === 'string') p.text = raw.text;
    if (['tile', 'center', 'both'].indexOf(raw.style) >= 0) p.style = raw.style;
    if (['same', 'jpg', 'png'].indexOf(raw.format) >= 0) p.format = raw.format;
    if (['auto', 'custom'].indexOf(raw.colorMode) >= 0) p.colorMode = raw.colorMode;
    if (['auto', 'custom'].indexOf(raw.strokeMode) >= 0) p.strokeMode = raw.strokeMode;
    if (typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color)) p.color = raw.color;
    if (typeof raw.strokeColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.strokeColor)) p.strokeColor = raw.strokeColor;
    if (typeof raw.suffix === 'string') p.suffix = raw.suffix.slice(0, 40);
    if (typeof raw.font === 'string' && (raw.font === 'upload' || findFont(raw.font))) p.font = raw.font;
    if (isFinite(raw.angle)) p.angle = clamp(Math.round(raw.angle), -90, 90);
    if (isFinite(raw.opacity)) p.opacity = clamp(Math.round(raw.opacity), 0, 100);
    if (isFinite(raw.gap)) p.gap = clamp(Math.round(raw.gap * 10) / 10, 1, 8);
    if (isFinite(raw.fontSize)) p.fontSize = clamp(Math.round(raw.fontSize), 0, 1200);
    if (isFinite(raw.strokeWidth)) p.strokeWidth = clamp(Math.round(raw.strokeWidth), 0, 10);
    if (isFinite(raw.quality)) p.quality = clamp(Math.round(raw.quality), 60, 100);
    if (isFinite(raw.maxSide)) p.maxSide = clamp(Math.round(raw.maxSide), 0, 20000);
    return p;
  }

  /* ================================================================ 注册 */

  MT.registry.addTool({
    id: 'image-watermark',
    name: '图片加水印',
    category: 'media',
    keywords: ['水印', '图片', '证件照', '隐私', 'EXIF', '元数据', '批量', 'watermark', '照片'],
    aliases: ['watermark', 'shuiyin', '加水印'],
    summary: '给图片批量加文字水印，导出自动清除 EXIF/GPS 等元数据，全部在浏览器本地处理',
    render: function (root, ctx) {
      var mobile = MT.util.isMobile();
      // 不落盘：参数与图片都只存在于当前标签页内存里（见 ADR-0003）
      var params = sanitizeParams(null);
      if (params.font === 'upload' || !findFont(params.font)) params.font = 'auto';

      var items = [];
      var currentId = 0;
      var uid = 0;
      var busy = false;
      var destroyed = false;
      var rafId = 0;
      var uploadedFace = null;
      var uploadedFontName = '';
      var lastResults = [];
      var lastZipBlob = null;
      var lastZipName = '';
      var resultUrls = [];
      var maxSideMode = MAX_SIDE_PRESETS.indexOf(params.maxSide) >= 0 ? 'preset' : 'custom';

      /* ---------------------------------------------------------------- 图片区 */

      var fileInput = el('input', { type: 'file', accept: 'image/*', multiple: true });
      fileInput.style.display = 'none';

      var dropzone = el('div', { class: 'wm-dropzone', role: 'button', tabindex: '0' }, [
        el('div', { class: 'wm-dropzone__title', text: '点击选择图片（可多张）' }),
        el('div', { class: 'wm-dropzone__hint', text: '支持 JPG / PNG / WebP / GIF / BMP；桌面可拖入或 Ctrl+V 粘贴' })
      ]);

      var previewCanvas = el('canvas', { class: 'wm-preview' });
      previewCanvas.style.display = 'none';
      var previewInfo = el('div', { class: 'wm-preview-info' });
      var previewWrap = el('div', { class: 'wm-preview-wrap' }, [previewCanvas, previewInfo]);
      previewWrap.style.display = 'none';

      var thumbs = el('div', { class: 'wm-thumbs' });
      thumbs.style.display = 'none';

      var imgMeta = el('span', { class: 'pane__meta', text: '0 张' });
      var addBtn = el('button', { type: 'button', class: 'pane__btn', title: '选择图片文件' }, '添加图片');

      var imgPane = el('section', { class: 'pane' }, [
        el('header', { class: 'pane__head' }, [
          el('h2', { class: 'pane__title', text: '图片' }),
          imgMeta,
          addBtn
        ]),
        el('div', { class: 'wm-images' }, [dropzone, fileInput, previewWrap, thumbs])
      ]);

      /* ---------------------------------------------------------------- 参数区 */

      var textArea = el('textarea', {
        class: 'wm-text',
        spellcheck: 'false',
        rows: '2',
        placeholder: '输入水印文字，支持 {date} {time} {name}，用 \\n 换行'
      });
      textArea.value = params.text;

      var textHint = el('div', {
        class: 'wm-hint',
        text: '占位符：{date} 日期、{time} 时间、{name} 原文件名；用 \\n 换行。'
      });

      var textGroup = el('div', { class: 'wm-group' }, [
        el('div', { class: 'wm-group__title', text: '文字' }),
        textArea,
        textHint
      ]);

      var segControls = [];

      function makeSeg(key, options) {
        var nodes = [];
        var wrap = el('div', { class: 'seg' });
        options.forEach(function (opt) {
          var b = el('button', { type: 'button', class: 'seg__btn', text: opt.label, dataset: { value: opt.value } });
          b.addEventListener('click', function () {
            if (key === 'fontMode') {
              if (opt.value === 'manual') {
                if (!params.fontSize) {
                  var auto = currentAutoDisplayPx();
                  params.fontSize = auto > 0 ? auto : 40;
                }
              } else {
                params.fontSize = 0;
              }
            } else {
              params[key] = opt.value;
            }
            afterChange();
            if (opt.afterPick) opt.afterPick();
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
          class: 'wm-range',
          min: opts.min,
          max: opts.max,
          step: opts.step
        });
        var num = el('input', {
          type: 'number',
          class: 'input wm-num',
          min: opts.min,
          max: opts.max,
          step: opts.step
        });

        function fromInput(v, source) {
          var n = parseFloat(v);
          if (!isFinite(n)) return;
          n = clamp(n, opts.min, opts.max);
          if (opts.decimals != null) {
            var f = Math.pow(10, opts.decimals);
            n = Math.round(n * f) / f;
          }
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

        var wrap = el('div', { class: 'wm-slider' }, [
          range,
          num,
          opts.unit ? el('span', { class: 'wm-unit', text: opts.unit }) : null
        ]);
        sliderControls.push({ key: key, range: range, num: num });
        return wrap;
      }

      function row(labelText, field) {
        return el('div', { class: 'wm-row' }, [
          el('span', { class: 'wm-label', text: labelText }),
          el('div', { class: 'wm-field' }, field)
        ]);
      }

      var styleSeg = makeSeg('style', [
        { value: 'tile', label: '平铺' },
        { value: 'center', label: '居中' },
        { value: 'both', label: '两者' }
      ]);

      var angleSlider = makeSlider('angle', { min: -90, max: 90, step: 1, decimals: 0, unit: '°' });
      var opacitySlider = makeSlider('opacity', { min: 0, max: 100, step: 1, decimals: 0, unit: '%' });
      var gapHint = el('div', { class: 'wm-hint' });
      var gapSlider = makeSlider('gap', { min: 1, max: 8, step: 0.1, decimals: 1, unit: '×' });

      var fontModeSeg = makeSeg('fontMode', [
        { value: 'auto', label: '自动' },
        { value: 'manual', label: '手动' }
      ]);
      var fontSizeHint = el('div', { class: 'wm-hint' });
      var fontSizeSlider = makeSlider('fontSize', { min: 8, max: 1200, step: 1, decimals: 0, unit: 'px' });

      var styleGroup = el('div', { class: 'wm-group' }, [
        el('div', { class: 'wm-group__title', text: '样式' }),
        row('排列', styleSeg),
        row('角度', angleSlider),
        row('不透明度', opacitySlider),
        row('密度', [gapSlider, gapHint]),
        row('字号', [fontModeSeg, fontSizeSlider, fontSizeHint])
      ]);

      var fontSelect = el('select', { class: 'select wm-select' });

      function rebuildFontOptions() {
        fontSelect.innerHTML = '';
        SYSTEM_FONTS.forEach(function (f) {
          fontSelect.appendChild(el('option', { value: f.id, text: f.label }));
        });
        if (uploadedFace) {
          fontSelect.appendChild(el('option', {
            value: 'upload',
            text: '上传字体：' + (uploadedFontName || '自定义字体')
          }));
        }
        fontSelect.value = params.font;
        if (fontSelect.value !== params.font) fontSelect.value = 'auto';
      }

      var fontFileInput = el('input', {
        type: 'file',
        accept: '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2'
      });
      fontFileInput.style.display = 'none';

      var uploadFontBtn = el('button', {
        type: 'button',
        class: 'btn wm-btn-sm',
        title: '上传 .ttf / .otf / .woff / .woff2 字体文件（仅当前页面有效）'
      }, '上传字体');

      var uploadHint = el('div', {
        class: 'wm-hint',
        text: '字体文件仅在当前页面内生效，刷新后恢复系统字体；不支持 .ttc。'
      });

      var fillModeSeg = makeSeg('colorMode', [
        { value: 'auto', label: '自动' },
        { value: 'custom', label: '自定义' }
      ]);
      var fillColor = el('input', { type: 'color', class: 'wm-color', title: '文字颜色' });

      var strokeModeSeg = makeSeg('strokeMode', [
        { value: 'auto', label: '自动' },
        { value: 'custom', label: '自定义' }
      ]);
      var strokeColor = el('input', { type: 'color', class: 'wm-color', title: '描边颜色' });
      var strokeWidthSlider = makeSlider('strokeWidth', { min: 0, max: 10, step: 1, decimals: 0, unit: 'px' });

      var fontGroup = el('div', { class: 'wm-group' }, [
        el('div', { class: 'wm-group__title', text: '字体与颜色' }),
        row('字体', [fontSelect, uploadFontBtn, fontFileInput, uploadHint]),
        row('文字颜色', [fillModeSeg, fillColor]),
        row('描边颜色', [strokeModeSeg, strokeColor]),
        row('描边宽度', strokeWidthSlider)
      ]);

      var formatSeg = makeSeg('format', [
        { value: 'same', label: '保持原格式' },
        { value: 'jpg', label: 'JPG' },
        { value: 'png', label: 'PNG' }
      ]);
      var qualitySlider = makeSlider('quality', { min: 60, max: 100, step: 1, decimals: 0, unit: '' });
      var qualityHint = el('div', { class: 'wm-hint', text: '仅 JPG 输出生效；PNG 为无损格式。' });

      var maxSideSelect = el('select', { class: 'select wm-select' });
      [['0', '不限制'], ['800', '800 px'], ['1200', '1200 px'], ['1600', '1600 px'], ['2000', '2000 px'], ['custom', '自定义']]
        .forEach(function (o) {
          maxSideSelect.appendChild(el('option', { value: o[0], text: o[1] }));
        });
      var maxSideCustom = el('input', {
        type: 'number',
        class: 'input wm-num',
        min: '100',
        max: '20000',
        step: '10',
        placeholder: '长边 px'
      });

      var suffixInput = el('input', {
        type: 'text',
        class: 'input wm-suffix',
        maxlength: '40',
        placeholder: '_水印'
      });

      var outputGroup = el('div', { class: 'wm-group' }, [
        el('div', { class: 'wm-group__title', text: '输出' }),
        row('文件格式', formatSeg),
        row('JPEG 质量', [qualitySlider, qualityHint]),
        row('长边限制', [maxSideSelect, maxSideCustom]),
        row('文件名后缀', suffixInput)
      ]);

      var paramsPane = el('section', { class: 'pane' }, [
        el('header', { class: 'pane__head' }, [
          el('h2', { class: 'pane__title', text: '水印参数' })
        ]),
        el('div', { class: 'wm-params' }, [textGroup, styleGroup, fontGroup, outputGroup])
      ]);

      /* ---------------------------------------------------------------- 结果区与工具栏 */

      var resultsList = el('div', { class: 'wm-results-list' });
      var resultsMeta = el('span', { class: 'pane__meta' });
      var zipBtn = el('button', { type: 'button', class: 'pane__btn', title: '重新下载 ZIP 压缩包' }, '打包下载 ZIP');
      zipBtn.style.display = 'none';

      var resultsPane = el('section', { class: 'pane wm-results' }, [
        el('header', { class: 'pane__head' }, [
          el('h2', { class: 'pane__title', text: '生成结果' }),
          resultsMeta,
          zipBtn
        ]),
        el('div', { class: 'wm-results-body' }, [resultsList])
      ]);
      resultsPane.style.display = 'none';

      var status = el('div', { class: 'status' });

      var genBtn = ui.btn(mobile ? '生成结果' : '生成并下载', function () { generate(); }, {
        primary: true,
        title: mobile ? '生成水印图片，结果可在下方逐张下载' : '生成水印图片并下载'
      });
      var resetBtn = ui.btn('恢复默认', function () {
        params = sanitizeParams(null);
        maxSideMode = 'preset';
        rebuildFontOptions();
        afterChange();
        ctx.toast('已恢复默认参数');
      }, { title: '恢复默认水印参数' });
      var clearBtn = ui.btn('清空图片', function () {
        items.slice().forEach(function (it) { removeItem(it); });
      }, { title: '移除所有已添加的图片' });

      var toolbar = el('div', { class: 'toolbar' }, [
        el('div', { class: 'toolbar__options' }, [
          el('span', {
            class: 'option option__label',
            text: '图片只在本机浏览器处理，不上传；导出会重新编码，自动去除 EXIF / GPS 等元数据'
          })
        ]),
        el('div', { class: 'toolbar__actions' }, [resetBtn, clearBtn, genBtn])
      ]);

      root.appendChild(toolbar);
      root.appendChild(el('div', { class: 'split wm-split' }, [imgPane, paramsPane]));
      root.appendChild(resultsPane);
      root.appendChild(status);

      /* ---------------------------------------------------------------- 绑定：文字 / 选择 / 滑块 */

      function afterChange() {
        syncControls();
        updatePreviewAndInfo();
        schedulePreview();
      }

      textArea.addEventListener('input', function () {
        params.text = textArea.value;
        afterChange();
      });

      fontSelect.addEventListener('change', function () {
        params.font = fontSelect.value;
        afterChange();
      });

      uploadFontBtn.addEventListener('click', function () { fontFileInput.click(); });
      fontFileInput.addEventListener('change', function () {
        if (fontFileInput.files && fontFileInput.files[0]) loadFontFile(fontFileInput.files[0]);
        fontFileInput.value = '';
      });

      fillColor.addEventListener('input', function () { params.color = fillColor.value; afterChange(); });
      strokeColor.addEventListener('input', function () { params.strokeColor = strokeColor.value; afterChange(); });

      maxSideSelect.addEventListener('change', function () {
        if (maxSideSelect.value === 'custom') {
          maxSideMode = 'custom';
          if (MAX_SIDE_PRESETS.indexOf(params.maxSide) >= 0) params.maxSide = 1200;
        } else {
          maxSideMode = 'preset';
          params.maxSide = parseInt(maxSideSelect.value, 10) || 0;
        }
        afterChange();
      });

      maxSideCustom.addEventListener('input', function () {
        if (maxSideCustom.value === '') return;
        var n = parseInt(maxSideCustom.value, 10);
        if (!isFinite(n)) return;
        params.maxSide = clamp(n, 100, 20000);
        afterChange();
      });
      maxSideCustom.addEventListener('blur', function () { syncControls(); });

      suffixInput.addEventListener('input', function () {
        params.suffix = suffixInput.value.slice(0, 40);
        afterChange();
      });

      /* ---------------------------------------------------------------- 图片输入 */

      dropzone.addEventListener('click', function () { fileInput.click(); });
      dropzone.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          fileInput.click();
        }
      });
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files.length) addFiles(fileInput.files);
        fileInput.value = '';
      });
      addBtn.addEventListener('click', function () { fileInput.click(); });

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
            luma: 0.5,
            loading: true
          };
          items.push(item);
          added.push(item);
          currentId = item.id;
        });

        renderThumbs();
        updatePreviewAndInfo();
        schedulePreview();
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
              updatePreviewAndInfo();
              schedulePreview();
              ctx.toast(item.name + ' 像素过大（' + Math.round(res.width * res.height / 1e6) +
                ' MP），手机端最多 24 MP，请先缩小', 'err');
              return;
            }
            item.bitmap = res.bitmap;
            item.width = res.width;
            item.height = res.height;
            item.url = res.url;
            item.loading = false;
            try {
              item.luma = computeLuma(res.bitmap, res.width, res.height);
            } catch (e) {
              item.luma = 0.5;
            }
            renderThumbs();
            updatePreviewAndInfo();
            schedulePreview();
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
              updatePreviewAndInfo();
              schedulePreview();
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
        var idx = items.indexOf(item);
        if (idx < 0) return;
        items.splice(idx, 1);
        revokeItem(item);
        if (currentId === item.id) {
          currentId = items.length ? items[Math.min(idx, items.length - 1)].id : 0;
        }
        renderThumbs();
        updatePreviewAndInfo();
        schedulePreview();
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
            class: 'wm-thumb' + (active ? ' is-active' : ''),
            title: item.name + (item.loading ? '（读取中…）' : '')
          });
          if (item.url) {
            wrap.appendChild(el('img', { src: item.url, alt: item.name }));
          } else {
            wrap.appendChild(el('span', { class: 'wm-thumb__loading', text: '…' }));
          }
          var rm = el('button', { type: 'button', class: 'wm-thumb__x', title: '移除这张图片', 'aria-label': '移除' }, '×');
          rm.addEventListener('click', function (ev) {
            ev.stopPropagation();
            removeItem(item);
          });
          wrap.appendChild(rm);
          wrap.addEventListener('click', function () {
            if (currentId === item.id) return;
            currentId = item.id;
            renderThumbs();
            updatePreviewAndInfo();
            schedulePreview();
          });
          thumbs.appendChild(wrap);
        });
      }

      function updatePreviewAndInfo() {
        imgMeta.textContent = items.length ? items.length + ' 张' : '0 张';
        var item = currentItem();
        if (!item) {
          previewInfo.textContent = '';
          previewWrap.style.display = 'none';
          return;
        }
        previewWrap.style.display = '';
        if (!item.bitmap) {
          previewInfo.textContent = item.loading ? '正在读取 ' + item.name + '…' : '';
          return;
        }
        var out = outputSize(item.width, item.height, params.maxSide);
        previewInfo.textContent = item.name + ' · ' + item.width + '×' + item.height + ' → 输出 ' + out.w + '×' + out.h;
      }

      /* ---------------------------------------------------------------- 参数同步 */

      function currentAutoDisplayPx() {
        var item = currentItem();
        if (!item || !item.bitmap) return 0;
        var out = outputSize(item.width, item.height, params.maxSide);
        var layout = computeLayout(params, out.w, out.h, item.luma, item.name, uploadedFace);
        return layout.mainPx;
      }

      function computeCurrent() {
        var item = currentItem();
        if (!item || !item.bitmap) return null;
        var out = outputSize(item.width, item.height, params.maxSide);
        var layout = computeLayout(params, out.w, out.h, item.luma, item.name, uploadedFace);
        return { item: item, outW: out.w, outH: out.h, layout: layout };
      }

      function syncControls() {
        if (params.font === 'upload' && !uploadedFace) params.font = 'auto';
        else if (params.font !== 'upload' && !findFont(params.font)) params.font = 'auto';

        if (document.activeElement !== textArea && textArea.value !== params.text) {
          textArea.value = params.text;
        }

        segControls.forEach(function (sc) {
          var cur = sc.key === 'fontMode'
            ? (params.fontSize > 0 ? 'manual' : 'auto')
            : params[sc.key];
          sc.nodes.forEach(function (n) {
            n.btn.classList.toggle('is-active', n.value === cur);
          });
        });

        sliderControls.forEach(function (sc) {
          var val = params[sc.key];
          if (sc.key === 'fontSize') {
            var autoMode = params.fontSize <= 0;
            sc.range.disabled = autoMode;
            sc.num.disabled = autoMode;
            if (autoMode) {
              var autoPx = currentAutoDisplayPx();
              val = autoPx > 0 ? autoPx : 32;
            }
          }
          if (sc.key === 'quality') {
            var pngOnly = params.format === 'png';
            sc.range.disabled = pngOnly;
            sc.num.disabled = pngOnly;
          }
          if (document.activeElement !== sc.range) sc.range.value = val;
          if (document.activeElement !== sc.num) sc.num.value = val;
        });

        fontSelect.value = params.font;
        if (fontSelect.value !== params.font) fontSelect.value = 'auto';

        fillColor.disabled = params.colorMode !== 'custom';
        fillColor.value = params.color;
        strokeColor.disabled = params.strokeMode !== 'custom';
        strokeColor.value = params.strokeColor;

        if (maxSideMode === 'custom') {
          maxSideSelect.value = 'custom';
          maxSideCustom.style.display = '';
          if (document.activeElement !== maxSideCustom) maxSideCustom.value = params.maxSide;
        } else {
          maxSideSelect.value = String(params.maxSide);
          maxSideCustom.style.display = 'none';
        }

        if (document.activeElement !== suffixInput) suffixInput.value = params.suffix;

        var cur = computeCurrent();
        var layout = cur ? cur.layout : null;

        if (layout && layout.tile) {
          gapHint.textContent = '横向间距 ' + layout.tile.gapX + ' px · 纵向间距 ' + layout.tile.gapY + ' px（按当前图）';
        } else if (layout) {
          gapHint.textContent = '当前是居中模式，密度只影响平铺';
        } else {
          gapHint.textContent = '添加图片后显示当前图的横向 / 纵向间距 px';
        }

        if (params.fontSize <= 0) {
          fontSizeHint.textContent = layout
            ? '自动字号：当前图 ' + layout.mainPx + ' px（宽度超出时自动缩小）'
            : '自动字号：按图幅计算（平铺约短边 ÷ 14，超出图宽自动缩小）';
        } else {
          fontSizeHint.textContent = '手动字号：' + params.fontSize + ' px（居中模式超出图宽 86% 时自动缩小）';
        }
      }

      /* ---------------------------------------------------------------- 预览 */

      function schedulePreview() {
        if (destroyed || rafId) return;
        rafId = requestAnimationFrame(function () {
          rafId = 0;
          if (!destroyed) renderPreview();
        });
      }

      function renderPreview() {
        var cur = computeCurrent();
        if (!cur) {
          previewCanvas.style.display = 'none';
          previewWrap.style.display = 'none';
          return;
        }
        previewWrap.style.display = '';
        previewCanvas.style.display = '';
        var item = cur.item;
        var ow = cur.outW;
        var oh = cur.outH;
        var scale = Math.min(1, PREVIEW_MAX / Math.max(ow, oh));
        var pw = Math.max(1, Math.round(ow * scale));
        var ph = Math.max(1, Math.round(oh * scale));

        previewCanvas.width = pw;
        previewCanvas.height = ph;
        var c = previewCanvas.getContext('2d');
        c.fillStyle = '#ffffff';
        c.fillRect(0, 0, pw, ph);
        try { c.drawImage(item.bitmap, 0, 0, pw, ph); } catch (e) { /* ignore */ }
        paintOverlay(c, cur.layout, ow, oh, scale);
        previewInfo.textContent = item.name + ' · ' + item.width + '×' + item.height + ' → 输出 ' + ow + '×' + oh;
      }

      /* ---------------------------------------------------------------- 字体上传 */

      function loadFontFile(file) {
        if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) {
          ctx.toast('仅支持 .ttf / .otf / .woff / .woff2（.ttc 不支持）', 'err');
          return;
        }
        if (typeof FontFace === 'undefined' || !file.arrayBuffer) {
          ctx.toast('当前浏览器不支持上传字体', 'err');
          return;
        }
        file.arrayBuffer().then(function (buf) {
          var face = new FontFace(FONT_FAMILY_UPLOAD, buf);
          return face.load();
        }).then(function (loaded) {
          if (destroyed) return;
          if (uploadedFace) {
            try { document.fonts.delete(uploadedFace); } catch (e) { /* ignore */ }
          }
          document.fonts.add(loaded);
          uploadedFace = loaded;
          uploadedFontName = baseName(file.name);
          params.font = 'upload';
          rebuildFontOptions();
          afterChange();
          ctx.toast('已应用字体：' + uploadedFontName);
        }).catch(function () {
          ctx.toast('字体加载失败，文件可能损坏或格式不支持', 'err');
        });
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

      function exportOne(item, usedNames) {
        return new Promise(function (resolve, reject) {
          if (!item.bitmap) {
            reject(new Error('图片未读取完成'));
            return;
          }
          var out = outputSize(item.width, item.height, params.maxSide);
          var ow = out.w;
          var oh = out.h;
          var canvas = document.createElement('canvas');
          canvas.width = ow;
          canvas.height = oh;
          var c = canvas.getContext('2d');
          c.fillStyle = '#ffffff';
          c.fillRect(0, 0, ow, oh);
          c.drawImage(item.bitmap, 0, 0, ow, oh);
          var layout = computeLayout(params, ow, oh, item.luma, item.name, uploadedFace);
          paintOverlay(c, layout, ow, oh, 1);

          var srcIsPng = item.ext === 'png' || item.file.type === 'image/png';
          var wantPng = params.format === 'png' || (params.format === 'same' && srcIsPng);
          var mime = wantPng ? 'image/png' : 'image/jpeg';
          var ext = wantPng ? '.png' : '.jpg';
          var filename = uniqueName(item.name + (params.suffix || '') + ext, usedNames);

          canvas.toBlob(function (blob) {
            if (!blob) {
              reject(new Error('浏览器编码失败（图片可能过大）'));
              return;
            }
            var url = URL.createObjectURL(blob);
            resultUrls.push(url);
            resolve({
              ok: true,
              id: item.id,
              name: item.file.name,
              filename: filename,
              blob: blob,
              url: url,
              width: ow,
              height: oh,
              size: blob.size
            });
          }, mime, wantPng ? undefined : clamp(params.quality, 60, 100) / 100);
        });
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
            resultsList.appendChild(el('div', { class: 'wm-result' }, [
              el('span', { class: 'wm-result__name', text: r.filename }),
              el('span', { class: 'wm-result__meta', text: r.width + '×' + r.height + ' · ' + fmtSize(r.size) }),
              dl
            ]));
          } else {
            resultsList.appendChild(el('div', { class: 'wm-result wm-result--err' }, [
              el('span', { class: 'wm-result__name', text: r.filename }),
              el('span', { class: 'wm-result__err', text: r.error || '生成失败' })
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
        if (!items.some(function (it) { return it.bitmap; })) {
          ctx.toast('图片还没读取完成，请稍等', 'err');
          return;
        }
        busy = true;
        genBtn.disabled = true;
        clearResults();

        var stamp = timestampName();
        var usedNames = {};
        var results = [];
        var okCount = 0;
        var failCount = 0;
        var idx = 0;

        function finish() {
          busy = false;
          genBtn.disabled = false;
          var okList = results.filter(function (r) { return r.ok; });
          var failText = failCount ? '，' + failCount + ' 张失败' : '';
          if (!okList.length) {
            setStatus('生成失败：' + failCount + ' 张图片均未成功', 'err');
            return;
          }
          if (mobile) {
            setStatus('生成完成：' + okCount + ' 张成功' + failText + '，点每张右侧「下载」保存到手机', failCount ? 'warn' : 'ok');
            return;
          }
          if (results.length === 1) {
            downloadBlob(okList[0].blob, okList[0].filename);
            setStatus('生成完成：' + okList[0].filename + '，已开始下载', 'ok');
            return;
          }
          lastZipName = '水印输出_' + stamp + '.zip';
          setStatus('生成完成：' + okCount + ' 张成功' + failText + '，正在打包 ZIP…', failCount ? 'warn' : 'ok');
          makeZipBlob(okList.map(function (r) { return { name: r.filename, blob: r.blob }; })).then(function (zip) {
            if (destroyed) return;
            lastZipBlob = zip;
            zipBtn.style.display = '';
            zipBtn.title = '重新下载 ' + lastZipName;
            downloadBlob(zip, lastZipName);
            setStatus('生成完成：' + okCount + ' 张成功' + failText + '，已下载 ZIP（共 ' + okList.length + ' 张）', failCount ? 'warn' : 'ok');
          }).catch(function (err) {
            setStatus('生成完成，但 ZIP 打包失败：' + ((err && err.message) || err), 'err');
          });
        }

        function step() {
          if (destroyed) {
            busy = false;
            return;
          }
          if (idx >= items.length) {
            finish();
            return;
          }
          var item = items[idx++];
          setStatus('正在生成 ' + idx + ' / ' + items.length + '：' + item.name);
          exportOne(item, usedNames).then(function (res) {
            okCount++;
            results.push(res);
          }).catch(function (err) {
            failCount++;
            results.push({
              ok: false,
              name: item.file.name,
              filename: item.file.name,
              error: (err && err.message) || '生成失败'
            });
          }).then(function () {
            lastResults = results.slice();
            renderResults();
            if (destroyed) {
              busy = false;
              return;
            }
            setTimeout(step, 0);
          });
        }

        step();
      }

      zipBtn.addEventListener('click', function () {
        if (lastZipBlob) downloadBlob(lastZipBlob, lastZipName);
      });

      /* ---------------------------------------------------------------- 初始化 */

      rebuildFontOptions();
      renderThumbs();
      syncControls();
      updatePreviewAndInfo();
      schedulePreview();
      setStatus('图片只在本机浏览器内存中处理，不上传、不保存；刷新或关闭页面即清空。导出的图片会重新编码并去掉 EXIF/GPS 等元数据。');

      return function cleanup() {
        destroyed = true;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        document.removeEventListener('paste', onPaste);
        items.slice().forEach(function (it) { revokeItem(it); });
        items = [];
        clearResults();
        if (uploadedFace) {
          try { document.fonts.delete(uploadedFace); } catch (e) { /* ignore */ }
          uploadedFace = null;
        }
        uploadedFontName = '';
        previewCanvas.width = 0;
        previewCanvas.height = 0;
        fileInput.value = '';
      };
    }
  });
})(window.MT);
