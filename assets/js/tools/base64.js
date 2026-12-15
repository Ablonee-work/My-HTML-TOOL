/* 工具：Base64 编解码
 * 中文按 UTF-8 处理；支持 URL 安全变体与每 76 字符折行。 */
(function (MT) {
  'use strict';

  var el = MT.util.el;

  var MODES = [
    { value: 'auto', label: '自动判断' },
    { value: 'encode', label: '编码' },
    { value: 'decode', label: '解码' }
  ];

  var VARIANTS = [
    { value: 'standard', label: '标准（+ /）' },
    { value: 'url', label: 'URL 安全（- _）' }
  ];

  var encoder = new TextEncoder();

  function bytesToBinary(bytes) {
    var out = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return out;
  }

  function encode(text) {
    return btoa(bytesToBinary(encoder.encode(text)));
  }

  function decodeToBytes(text) {
    var binary = atob(text);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function hexPreview(bytes, limit) {
    var count = Math.min(bytes.length, limit || 32);
    var parts = [];
    for (var i = 0; i < count; i++) {
      parts.push((bytes[i] < 16 ? '0' : '') + bytes[i].toString(16));
    }
    return parts.join(' ') + (bytes.length > count ? ' …（共 ' + bytes.length + ' 字节）' : '');
  }

  function wrap(text) {
    return text.replace(/(.{76})/g, '$1\n');
  }

  function looksLikeBase64(text) {
    var compact = text.replace(/\s+/g, '');
    if (!compact || compact.length < 4) return false;
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return false;
    var normalized = compact.replace(/-/g, '+').replace(/_/g, '/');
    if (normalized.length % 4 === 1) return false;
    try {
      atob(normalized.length % 4 ? normalized + '===='.slice(normalized.length % 4) : normalized);
      return true;
    } catch (err) {
      return false;
    }
  }

  function render(root, ctx) {
    var state = { mode: 'auto', variant: 'standard', wrap: false };
    var workbench = null;

    function convert() {
      var raw = workbench.getInput();
      if (!raw.trim()) {
        workbench.setOutput('');
        workbench.setStatus('等待输入');
        return;
      }

      var mode = state.mode;
      if (mode === 'auto') mode = looksLikeBase64(raw) ? 'decode' : 'encode';

      if (mode === 'encode') {
        var encoded = encode(raw);
        if (state.variant === 'url') encoded = encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        if (state.wrap) encoded = wrap(encoded);
        workbench.setOutput(encoded);
        workbench.setStatus('已编码 · UTF-8 · ' + MT.util.num(encoder.encode(raw).length) + ' 字节 → ' +
          MT.util.num(encoded.length) + ' 字符', 'ok');
        return;
      }

      var compact = raw.replace(/\s+/g, '');
      var normalized = compact.replace(/-/g, '+').replace(/_/g, '/');
      var padding = normalized.length % 4;
      if (padding === 1) {
        workbench.setOutput('');
        workbench.setStatus('这不是合法的 Base64：长度不对（除以 4 余 1）', 'err');
        return;
      }
      if (padding) normalized += '===='.slice(padding);

      var bytes;
      try {
        bytes = decodeToBytes(normalized);
      } catch (err) {
        workbench.setOutput('');
        workbench.setStatus('解码失败：含非法字符或填充错误', 'err');
        return;
      }

      var text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch (err) {
        workbench.setOutput(hexPreview(bytes));
        workbench.setStatus('解码出 ' + MT.util.num(bytes.length) + ' 字节，但不是有效的 UTF-8 文本，下面按十六进制显示', 'warn');
        return;
      }

      workbench.setOutput(text);
      workbench.setStatus('已解码 · ' + MT.util.num(bytes.length) + ' 字节 → ' + MT.util.num(text.length) + ' 字符', 'ok');
    }

    workbench = ctx.workbench({
      inputTitle: '原文或 Base64',
      outputTitle: '结果',
      inputPlaceholder: '随便贴点东西：中文、代码、base64 都行',
      onInput: convert,
      actions: [
        { label: '转换', primary: true, onClick: convert },
        {
          label: '交换',
          title: '把结果放回输入框，方便反向再转一次',
          onClick: function () {
            var out = workbench.output.value;
            if (!out) return;
            workbench.setInput(out);
            state.mode = state.mode === 'encode' ? 'decode' : 'encode';
            modeSelect.value = state.mode;
            convert();
          }
        },
        {
          label: '清空',
          ghost: true,
          onClick: function () {
            workbench.setInput('');
            workbench.setOutput('');
            workbench.setStatus('');
            workbench.input.focus();
          }
        }
      ]
    });

    var modeSelect = el('select', { class: 'select', title: '编码还是解码' },
      MODES.map(function (item) { return el('option', { value: item.value }, item.label); }));
    modeSelect.value = state.mode;
    modeSelect.addEventListener('change', function () {
      state.mode = modeSelect.value;
      convert();
    });

    var variantSelect = el('select', { class: 'select', title: 'Base64 变体' },
      VARIANTS.map(function (item) { return el('option', { value: item.value }, item.label); }));
    variantSelect.value = state.variant;
    variantSelect.addEventListener('change', function () {
      state.variant = variantSelect.value;
      convert();
    });

    var wrapBox = el('input', { type: 'checkbox', id: 'base64Wrap' });
    wrapBox.addEventListener('change', function () {
      state.wrap = wrapBox.checked;
      convert();
    });

    workbench.options.appendChild(el('span', { class: 'option' }, [
      el('span', { class: 'option__label', text: '模式' }),
      modeSelect
    ]));
    workbench.options.appendChild(el('span', { class: 'option' }, [
      el('span', { class: 'option__label', text: '变体' }),
      variantSelect
    ]));
    workbench.options.appendChild(el('label', { class: 'option option--check', for: 'base64Wrap' }, [
      wrapBox,
      el('span', { text: '每 76 字符换行' })
    ]));

    return function cleanup() {
      // 无全局监听需要解绑
    };
  }

  MT.registry.addTool({
    id: 'base64',
    name: 'Base64 编解码',
    category: 'codec',
    keywords: ['base64', 'btoa', 'atob', 'encode', 'decode', '编码', '解码', 'url safe'],
    summary: '文本与 Base64 互转，中文按 UTF-8 处理，支持 URL 安全变体。',
    render: render
  });
})(window.MT);
