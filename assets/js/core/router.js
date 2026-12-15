/* 我的工具 —— hash 路由
 * 只支持 hash：file:// 下没有服务器做 history fallback，路径式路由刷新即 404。
 * 形式：#/工具id?参数=值   （输入内容不进 URL，见 ADR-0002） */
(function (global) {
  'use strict';

  var MT = global.MT;

  var listeners = [];
  var current = { path: '', params: {} };
  var scheduled = false;

  function decode(value) {
    try { return decodeURIComponent(String(value).replace(/\+/g, ' ')); }
    catch (e) { return String(value); }
  }

  function parse(hash) {
    var raw = String(hash || '').replace(/^#/, '');
    if (!raw || raw === '/') return { path: '', params: {} };
    if (raw.charAt(0) === '/') raw = raw.slice(1);

    var mark = raw.indexOf('?');
    var path = mark < 0 ? raw : raw.slice(0, mark);
    var query = mark < 0 ? '' : raw.slice(mark + 1);
    var params = {};

    query.split('&').forEach(function (pair) {
      if (!pair) return;
      var eq = pair.indexOf('=');
      var key = eq < 0 ? pair : pair.slice(0, eq);
      var value = eq < 0 ? '' : pair.slice(eq + 1);
      params[decode(key)] = decode(value);
    });

    return { path: decode(path).replace(/\/+$/, ''), params: params };
  }

  function serialize(path, params) {
    var out = '#/' + (path || '');
    var pairs = [];
    Object.keys(params || {}).forEach(function (key) {
      var value = params[key];
      if (value == null || value === '') return;
      pairs.push(encodeURIComponent(key) + '=' + encodeURIComponent(value));
    });
    if (pairs.length) out += '?' + pairs.join('&');
    return out;
  }

  /** hashchange 与手动 navigate 可能同时触发，合并成一次渲染 */
  function scheduleEmit() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(function () {
      scheduled = false;
      emit();
    }, 0);
  }

  function emit() {
    current = parse(location.hash);
    listeners.forEach(function (fn) {
      try { fn(current); }
      catch (err) { console.error('[router] 渲染失败', err); }
    });
  }

  var router = {
    parse: parse,
    serialize: serialize,

    start: function (fn) {
      listeners.push(fn);
      global.addEventListener('hashchange', scheduleEmit);
      emit();
    },

    navigate: function (path, params, replace) {
      var target = serialize(path, params);
      if (location.hash === target) {
        emit();
        return;
      }
      if (replace) {
        try {
          history.replaceState(null, '', target);
          scheduleEmit();
          return;
        } catch (e) {
          // file:// 下个别浏览器禁止 replaceState，退化为普通跳转
        }
      }
      location.hash = target;
    },

    current: function () {
      return current;
    }
  };

  MT.router = router;
})(window);
