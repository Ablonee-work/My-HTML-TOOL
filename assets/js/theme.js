/* 主题初始化：只读系统偏好，不写任何存储（见 ADR-0003）
 * 放在 <head> 里同步执行，避免深色模式下的白屏闪烁。 */
(function () {
  'use strict';
  try {
    var mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    document.documentElement.setAttribute('data-theme', mq && mq.matches ? 'dark' : 'light');
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
