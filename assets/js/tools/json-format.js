/* 工具：JSON 格式化 / 压缩 / 校验
 * 纯本地解析，不做任何网络请求；解析失败会指出出错的行列位置。 */
(function (MT) {
  'use strict';

  var el = MT.util.el;

  var INDENTS = [
    { value: '2', label: '2 空格' },
    { value: '4', label: '4 空格' },
    { value: 'tab', label: 'Tab' },
    { value: '0', label: '压成一行' }
  ];

  var SAMPLE = [
    '{',
    '  "名称": "我的工具",',
    '  "版本": 1,',
    '  "离线": true,',
    '  "分类": ["编码解码", "文本处理", "开发工具"],',
    '  "作者": { "名字": "我", "邮箱": null },',
    '  "工具": [',
    '    { "id": "json-format", "分类": "dev", "标签": ["json", "格式化"] },',
    '    { "id": "timestamp", "分类": "datetime", "标签": ["时间戳", "unix"] },',
    '    { "id": "base64", "分类": "codec", "标签": ["base64", "btoa"] }',
    '  ]',
    '}'
  ].join('\n');

  /* 递归按键名排序，数组保持原顺序 */
  function sortDeep(value) {
    if (Array.isArray(value)) {
      return value.map(sortDeep);
    }
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; })
        .forEach(function (key) { out[key] = sortDeep(value[key]); });
      return out;
    }
    return value;
  }

  /* V8 的报错里带 "at position 42"，拿来换算行列 */
  function positionOf(message) {
    var match = /position (\d+)/i.exec(message || '');
    return match ? parseInt(match[1], 10) : -1;
  }

  function locate(text, position) {
    var before = text.slice(0, position).split('\n');
    return { line: before.length, column: before[before.length - 1].length + 1 };
  }

  function describe(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return '数组（' + value.length + ' 项）';
    switch (typeof value) {
      case 'object': return '对象（' + Object.keys(value).length + ' 个键）';
      case 'string': return '字符串';
      case 'number': return '数字';
      case 'boolean': return '布尔值';
      default: return typeof value;
    }
  }

  function indentOf(value) {
    if (value === 'tab') return '\t';
    if (value === '0') return '';
    return new Array(parseInt(value, 10) + 1).join(' ');
  }

  MT.registry.addTool({
    id: 'json-format',
    name: 'JSON 格式化',
    category: 'dev',
    keywords: ['json', 'format', 'pretty', 'minify', 'validate', '格式化', '压缩', '校验'],
    summary: '格式化、压缩和校验 JSON，出错时直接告诉你第几行第几列。',
    render: function (root, ctx) {
      var state = { indent: '2', sort: false };
      var workbench = null;

      function convert() {
        var text = workbench.getInput();

        if (!text.trim()) {
          workbench.setOutput('');
          workbench.setStatus('等待输入');
          return;
        }

        var data;
        try {
          data = JSON.parse(text);
        } catch (err) {
          var position = positionOf(err.message);
          var where = '';
          if (position >= 0) {
            var point = locate(text, position);
            where = '（第 ' + point.line + ' 行第 ' + point.column + ' 列）';
          }
          workbench.setOutput('');
          workbench.setStatus('解析失败' + where + '：' + err.message, 'err');
          return;
        }

        var prepared = state.sort ? sortDeep(data) : data;
        var indent = indentOf(state.indent);
        var output;
        try {
          output = JSON.stringify(prepared, null, indent);
        } catch (err) {
          // 例如循环引用，理论上 JSON.parse 不会产生
          workbench.setOutput('');
          workbench.setStatus('序列化失败：' + err.message, 'err');
          return;
        }

        if (output === undefined) output = '';

        workbench.setOutput(output);
        workbench.setStatus(
          '解析成功 · ' + describe(data) + ' · 输出 ' + MT.util.num(output.length) + ' 字符' +
          (indent === '' ? '（已压缩成一行）' : ''),
          'ok'
        );
      }

      workbench = ctx.workbench({
        inputTitle: 'JSON 输入',
        outputTitle: '结果',
        inputPlaceholder: '把 JSON 粘在这里，或者点右上角「示例」',
        onInput: convert,
        actions: [
          { label: '格式化', primary: true, onClick: convert },
          {
            label: '压缩',
            onClick: function () {
              indentSelect.value = '0';
              state.indent = '0';
              convert();
            }
          },
          {
            label: '示例',
            onClick: function () {
              workbench.setInput(SAMPLE);
              convert();
              workbench.input.focus();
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

      var indentSelect = el('select', { class: 'select', title: '缩进方式' },
        INDENTS.map(function (item) {
          return el('option', { value: item.value }, item.label);
        }));
      indentSelect.value = state.indent;
      indentSelect.addEventListener('change', function () {
        state.indent = indentSelect.value;
        convert();
      });

      var sortBox = el('input', { type: 'checkbox', id: 'jsonSortKeys' });
      sortBox.addEventListener('change', function () {
        state.sort = sortBox.checked;
        convert();
      });

      workbench.options.appendChild(el('span', { class: 'option' }, [
        el('span', { class: 'option__label', text: '缩进' }),
        indentSelect
      ]));
      workbench.options.appendChild(el('label', { class: 'option option--check', for: 'jsonSortKeys' }, [
        sortBox,
        el('span', { text: '按键名排序' })
      ]));

      return function cleanup() {
        // 本工具没有需要解绑的全局监听
      };
    }
  });
})(window.MT);
