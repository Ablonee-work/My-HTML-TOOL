/* 工具：时间戳转换
 * 支持 Unix 时间戳（秒/毫秒/自动）与常见日期字符串双向换算，全部按本机时区解释。 */
(function (MT) {
  'use strict';

  var el = MT.util.el;
  var WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  var UNITS = [
    { value: 'auto', label: '自动识别' },
    { value: 's', label: '秒' },
    { value: 'ms', label: '毫秒' }
  ];

  function pad(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function dateText(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function timeText(date) {
    return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
  }

  function localText(date) {
    return dateText(date) + ' ' + timeText(date) + ' ' + WEEK[date.getDay()];
  }

  function utcText(date) {
    return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate()) +
      ' ' + pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes()) + ':' + pad(date.getUTCSeconds());
  }

  /* 把「3 分钟前 / 2 天后」这种相对说法算出来，跨度的量级决定用哪个单位 */
  function relativeText(date) {
    var diff = date.getTime() - Date.now();
    var ahead = diff > 0;
    var seconds = Math.abs(diff) / 1000;
    var value;
    var unit;

    if (seconds < 45) { value = Math.round(seconds); unit = '秒'; }
    else if (seconds < 3600) { value = Math.round(seconds / 60); unit = '分钟'; }
    else if (seconds < 86400) { value = Math.round(seconds / 3600); unit = '小时'; }
    else if (seconds < 86400 * 30) { value = Math.round(seconds / 86400); unit = '天'; }
    else if (seconds < 86400 * 365) { value = Math.round(seconds / (86400 * 30)); unit = '个月'; }
    else { value = (seconds / (86400 * 365)).toFixed(1); unit = '年'; }

    if (value === 0) return '就是现在';
    return (ahead ? value + ' ' + unit + '后' : value + ' ' + unit + '前');
  }

  function buildFromParts(text) {
    var normalized = text
      .replace(/[年/.]/g, '-')
      .replace(/月/g, '-')
      .replace(/日/g, ' ')
      .replace(/T/, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    var match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?: (\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(normalized);
    if (!match) return null;

    var date = new Date(
      parseInt(match[1], 10),
      parseInt(match[2], 10) - 1,
      parseInt(match[3], 10),
      match[4] ? parseInt(match[4], 10) : 0,
      match[5] ? parseInt(match[5], 10) : 0,
      match[6] ? parseInt(match[6], 10) : 0
    );

    // Date 会把 2 月 31 日悄悄滚到 3 月，这里挡一下
    if (date.getMonth() !== parseInt(match[2], 10) - 1) return null;
    return date;
  }

  function parseInput(raw, unit) {
    var text = raw.trim();
    if (!text) return null;

    if (/^(now|现在|当前)$/i.test(text)) return new Date();

    if (/^-?\d+(\.\d+)?$/.test(text)) {
      var number = parseFloat(text);
      var ms;
      if (unit === 's') ms = number * 1000;
      else if (unit === 'ms') ms = number;
      else ms = Math.abs(number) >= 1e11 ? number : number * 1000;

      var fromNumber = new Date(ms);
      if (isNaN(fromNumber.getTime())) throw new Error('这个时间戳换算不出有效日期');
      return fromNumber;
    }

    var date = buildFromParts(text) || new Date(text);
    if (isNaN(date.getTime())) throw new Error('看不懂这个日期，试试 2024-01-01 12:00:00 或 1704067200');
    return date;
  }

  function render(root, ctx) {
    var unit = 'auto';
    var workbench = null;
    var ticker = null;

    function convert() {
      var text = workbench.getInput();
      if (!text.trim()) {
        workbench.setOutput('');
        workbench.setStatus('等待输入');
        return;
      }

      var date;
      try {
        date = parseInput(text, unit);
      } catch (err) {
        workbench.setOutput('');
        workbench.setStatus(err.message, 'err');
        return;
      }

      if (!date) {
        workbench.setOutput('');
        workbench.setStatus('等待输入');
        return;
      }

      var lines = [
        ['本地时间', localText(date)],
        ['ISO 8601', date.toISOString()],
        ['UTC', utcText(date) + ' UTC'],
        ['时间戳（秒）', String(Math.floor(date.getTime() / 1000))],
        ['时间戳（毫秒）', String(date.getTime())],
        ['距今', relativeText(date)]
      ];

      workbench.setOutput(lines.map(function (row) {
        return row[0] + '  ' + row[1];
      }).join('\n'));

      workbench.setStatus('已按本机时区解释 · 当前时区 ' + (Intl.DateTimeFormat().resolvedOptions().timeZone || '本地'), 'ok');
    }

    // 顶部常驻的「现在」，每秒刷新，方便直接对着看
    var nowText = el('span', { class: 'nowbar__time' });
    var copyNow = MT.ui.btn('复制秒级', function () {
      MT.ui.copy(String(Math.floor(Date.now() / 1000)));
    }, { ghost: true });

    root.appendChild(el('div', { class: 'nowbar' }, [
      el('span', { class: 'nowbar__label', text: '现在' }),
      nowText,
      copyNow
    ]));

    workbench = ctx.workbench({
      inputTitle: '时间戳或日期',
      outputTitle: '换算结果',
      inputPlaceholder: '1704067200 / 1704067200000 / 2024-01-01 12:00:00',
      onInput: convert,
      actions: [
        { label: '换算', primary: true, onClick: convert },
        {
          label: '填入现在',
          onClick: function () {
            workbench.setInput(String(Math.floor(Date.now() / 1000)));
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

    var unitSelect = el('select', { class: 'select', title: '输入的时间戳按什么单位解释' },
      UNITS.map(function (item) { return el('option', { value: item.value }, item.label); }));
    unitSelect.value = unit;
    unitSelect.addEventListener('change', function () {
      unit = unitSelect.value;
      convert();
    });

    workbench.options.appendChild(el('span', { class: 'option' }, [
      el('span', { class: 'option__label', text: '输入单位' }),
      unitSelect
    ]));

    function refreshNow() {
      var now = new Date();
      nowText.textContent = localText(now) + '  ·  ' + Math.floor(now.getTime() / 1000);
    }

    refreshNow();
    ticker = setInterval(refreshNow, 1000);

    return function cleanup() {
      if (ticker) clearInterval(ticker);
      ticker = null;
    };
  }

  MT.registry.addTool({
    id: 'timestamp',
    name: '时间戳转换',
    category: 'datetime',
    keywords: ['timestamp', 'unix', 'time', 'date', '时间戳', '日期', '时间', '秒', '毫秒'],
    summary: 'Unix 时间戳与日期互转，顺带给出 ISO 8601、UTC 和「距今多久」。',
    render: render
  });
})(window.MT);
