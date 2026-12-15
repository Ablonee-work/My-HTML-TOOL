/* 我的工具 —— 分类数据
 * 分类是静态数据：一个工具只属于一个分类，空分类不会出现在导航里。 */
(function (global) {
  'use strict';

  global.MT.registry.defineCategories([
    { id: 'codec', name: '编码解码', desc: 'Base64、URL、HTML 实体、进制、二维码' },
    { id: 'text', name: '文本处理', desc: '字数统计、去重、替换、排序、比对、正则' },
    { id: 'dev', name: '开发工具', desc: 'JSON、XML、SQL 格式化，编码转换，正则调试' },
    { id: 'crypto', name: '加密哈希', desc: 'MD5 / SHA、HMAC、JWT、AES、随机密码' },
    { id: 'datetime', name: '时间日期', desc: '时间戳、日期计算、时区、Cron' },
    { id: 'network', name: '网络工具', desc: 'IP、子网、URL 解析、UA、状态码' },
    { id: 'calc', name: '计算换算', desc: '单位换算、百分比、进制计算' },
    { id: 'media', name: '图像颜色', desc: '颜色格式、图片转 Base64、取色' }
  ]);
})(window);
