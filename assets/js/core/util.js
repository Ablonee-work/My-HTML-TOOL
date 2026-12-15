/* 我的工具 —— 通用工具函数
 * 传统 script + 全局命名空间 MT（见 ADR-0001：不使用 ES module） */
(function (global) {
  'use strict';

  var MT = global.MT || (global.MT = {});

  function appendChild(node, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) {
      child.forEach(function (item) { appendChild(node, item); });
      return;
    }
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  var util = {
    /** 创建元素：el('div', { class: 'x', text: '...', onclick: fn, dataset: {...} }, [子节点]) */
    el: function (tag, attrs, children) {
      var node = document.createElement(tag);
      if (attrs) {
        Object.keys(attrs).forEach(function (key) {
          var value = attrs[key];
          if (value == null || value === false) return;
          if (key === 'class') node.className = value;
          else if (key === 'text') node.textContent = value;
          else if (key === 'dataset') {
            Object.keys(value).forEach(function (k) { node.dataset[k] = value[k]; });
          } else if (key === 'style' && typeof value === 'object') {
            Object.keys(value).forEach(function (k) { node.style[k] = value[k]; });
          } else if (key.slice(0, 2) === 'on' && typeof value === 'function') {
            node.addEventListener(key.slice(2).toLowerCase(), value);
          } else {
            node.setAttribute(key, value === true ? '' : value);
          }
        });
      }
      appendChild(node, children);
      return node;
    },

    /** 千分位数字 */
    num: function (n) {
      return Number(n).toLocaleString('zh-CN');
    },

    /** HTML 转义（仅用于必须拼字符串的地方） */
    escapeHtml: function (str) {
      return String(str).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    },

    debounce: function (fn, wait) {
      var timer = null;
      return function () {
        var args = arguments, self = this;
        clearTimeout(timer);
        timer = setTimeout(function () { fn.apply(self, args); }, wait);
      };
    },

    /** 手机端判定：UA 明确是手机/平板，或窄屏 + 触摸主指针（iPadOS 桌面 UA 也能识别） */
    isMobile: function () {
      var ua = navigator.userAgent || '';
      if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
      return !!(navigator.maxTouchPoints > 1 &&
        global.matchMedia &&
        global.matchMedia('(pointer: coarse)').matches &&
        global.matchMedia('(max-width: 960px)').matches);
    },

    /** 复制文本：优先 Clipboard API，降级到 execCommand（file:// 下前者可能不可用） */
    copy: function (text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).catch(function () {
          return legacyCopy(text);
        });
      }
      return legacyCopy(text);
    },

    /** 读取剪贴板（可能被浏览器拒绝，调用方必须处理失败） */
    paste: function () {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        return Promise.reject(new Error('当前浏览器不允许读取剪贴板'));
      }
      return navigator.clipboard.readText();
    },

    /** 触发浏览器下载（超过阈值的大结果用这个，不塞进 DOM） */
    download: function (text, filename, mime) {
      var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename || 'output.txt';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
  };

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      area.setSelectionRange(0, area.value.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(area);
      ok ? resolve() : reject(new Error('复制失败，请手动选中文本复制'));
    });
  }

  MT.util = util;
})(window);
