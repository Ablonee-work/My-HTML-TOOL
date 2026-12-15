/* 我的工具 —— 启动入口
 * 骨架脚本全部加载完毕、工具也都注册完之后才执行。 */
(function () {
  'use strict';

  // 旧版本曾把工具参数和主题明文写进 localStorage；这里一次性清掉遗留数据。
  // 当前版本不向浏览器存储写任何内容（见 docs/adr/0003-no-persistence.md）。
  try {
    var legacyKeys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf('mytools:') === 0) legacyKeys.push(key);
    }
    legacyKeys.forEach(function (key) { localStorage.removeItem(key); });
  } catch (e) { /* 隐私模式 / 存储被禁用：没有遗留数据可清 */ }

  if (!window.MT || !window.MT.ui) {
    document.body.insertAdjacentHTML('afterbegin',
      '<div style="padding:16px;font-family:sans-serif;color:#d0342c">' +
      '脚本加载顺序有误：assets/js/core/ui.js 没有执行。请检查 index.html 的 script 顺序。</div>');
    return;
  }

  window.MT.ui.init();
})();
