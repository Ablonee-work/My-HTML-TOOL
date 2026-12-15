/* 我的工具 —— 工具注册表
 * 站内"有哪些工具、各自什么属性"的唯一来源：导航、首页卡片、搜索、深链接都从这里派生。
 * 加一个工具只需 addTool 一条，不必改动任何导航或搜索代码（见 ADR-0002）。 */
(function (global) {
  'use strict';

  var MT = global.MT || (global.MT = {});

  var categories = [];
  var tools = [];
  var byId = Object.create(null);

  function lower(value) {
    return String(value == null ? '' : value).toLowerCase();
  }

  var registry = {
    /** 分类是静态数据，一次声明；未声明的分类视为错误 */
    defineCategories: function (list) {
      categories = list.slice();
      return registry;
    },

    categories: function () {
      return categories.slice();
    },

    category: function (id) {
      for (var i = 0; i < categories.length; i++) {
        if (categories[i].id === id) return categories[i];
      }
      return null;
    },

    addTool: function (tool) {
      if (!tool || !tool.id) {
        console.error('[registry] 工具缺少 id，已忽略', tool);
        return registry;
      }
      if (byId[tool.id]) {
        console.error('[registry] 工具 id 重复，已忽略：' + tool.id);
        return registry;
      }
      if (!registry.category(tool.category)) {
        console.error('[registry] 工具 ' + tool.id + ' 使用了未定义的分类：' + tool.category);
        return registry;
      }
      if (typeof tool.render !== 'function') {
        console.error('[registry] 工具 ' + tool.id + ' 缺少 render 函数');
        return registry;
      }

      tool.keywords = tool.keywords || [];
      tool.aliases = tool.aliases || [];
      // 搜索索引：名称、id、说明、关键词、别名（含拼音首字母）一起检索
      tool._index = lower([tool.name, tool.id, tool.summary || ''].concat(tool.keywords, tool.aliases).join(' '));

      tools.push(tool);
      byId[tool.id] = tool;
      return registry;
    },

    tools: function () {
      return tools.slice();
    },

    tool: function (id) {
      return byId[id] || null;
    },

    byCategory: function (categoryId) {
      return tools.filter(function (tool) { return tool.category === categoryId; });
    },

    /** 只返回至少有一个工具的分类——空分类不出现在导航里 */
    usedCategories: function () {
      return categories.filter(function (category) {
        return tools.some(function (tool) { return tool.category === category.id; });
      });
    },

    /** 模糊搜索：所有词都要命中；名称前缀命中 > 名称包含 > 其他属性命中 */
    search: function (query) {
      var q = lower(query).trim();
      if (!q) return tools.slice();

      var terms = q.split(/\s+/).filter(Boolean);
      var scored = tools.map(function (tool) {
        var score = 0;
        var name = lower(tool.name);
        for (var i = 0; i < terms.length; i++) {
          var term = terms[i];
          if (tool._index.indexOf(term) < 0) return null;
          if (name.indexOf(term) === 0) score += 100;
          else if (name.indexOf(term) > 0) score += 40;
          else if (lower(tool.id).indexOf(term) === 0) score += 30;
          else score += 10;
        }
        return { tool: tool, score: score };
      }).filter(Boolean);

      scored.sort(function (a, b) {
        return b.score - a.score || a.tool.name.localeCompare(b.tool.name, 'zh-CN');
      });
      return scored.map(function (item) { return item.tool; });
    }
  };

  MT.registry = registry;
})(window);
