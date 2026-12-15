/* 我的工具 —— 骨架界面
 * 负责：分类导航、首页卡片、工具页外壳、搜索、命令面板、主题、状态提示。
 * 工具只往 tool.render(root, ctx) 给的容器里画东西，不碰这里的任何代码。 */
(function (global) {
  'use strict';

  var MT = global.MT;
  var util = MT.util;
  var el = util.el;
  var router = MT.router;
  var registry = MT.registry;

  var dom = {};
  var state = { q: '', cat: '' };
  var routeState = { path: '', params: {} };
  var cleanupFn = null;
  var palette = { open: false, items: [], index: 0 };
  var toastTimer = null;

  var ui = MT.ui = {};

  /* ================================================================ 基础组件 */

  ui.btn = function (label, onClick, opts) {
    opts = opts || {};
    var classes = 'btn';
    if (opts.primary) classes += ' btn--primary';
    if (opts.ghost) classes += ' btn--ghost';
    var btn = el('button', { type: 'button', class: classes, title: opts.title || '' }, label);
    if (opts.disabled) btn.disabled = true;
    if (onClick) btn.addEventListener('click', onClick);
    return btn;
  };

  ui.field = function (label, control) {
    return el('label', { class: 'field' }, [
      el('span', { class: 'field__label', text: label }),
      control
    ]);
  };

  ui.toast = function (message, kind) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.className = 'toast is-show' + (kind === 'err' ? ' toast--err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { dom.toast.className = 'toast'; }, 1800);
  };

  ui.copy = function (text) {
    if (!text) {
      ui.toast('没有可复制的内容', 'err');
      return Promise.resolve(false);
    }
    return util.copy(text).then(function () {
      ui.toast('已复制到剪贴板');
      return true;
    }).catch(function (err) {
      ui.toast(err && err.message ? err.message : '复制失败', 'err');
      return false;
    });
  };

  /* ================================================================ 工作台
   * 左输入右输出的双栏模板：JSON、Base64 这类"文本进、文本出"的工具都用它，
   * 保证所有工具的操作手感一致（粘贴 / 复制 / 清空 / 示例 / Ctrl+Enter）。 */

  ui.workbench = function (container, opts) {
    opts = opts || {};

    var input = el('textarea', {
      class: 'io__area',
      spellcheck: 'false',
      autocomplete: 'off',
      placeholder: opts.inputPlaceholder || '在这里输入…'
    });
    if (opts.inputReadOnly) input.setAttribute('readonly', '');

    var output = el('textarea', {
      class: 'io__area io__area--out',
      spellcheck: 'false',
      placeholder: opts.outputPlaceholder || '结果会出现在这里'
    });
    output.setAttribute('readonly', '');

    var inputCount = el('span', { class: 'pane__meta' });
    var outputCount = el('span', { class: 'pane__meta' });
    var status = el('div', { class: 'status' });
    var optionsSlot = el('div', { class: 'toolbar__options' });
    var actionsSlot = el('div', { class: 'toolbar__actions' });

    var pasteBtn = el('button', { type: 'button', class: 'pane__btn', title: '从剪贴板粘贴' }, '粘贴');
    pasteBtn.addEventListener('click', function () {
      util.paste().then(function (text) {
        input.value = (input.value ? input.value + '\n' : '') + text;
        syncCounts();
        run();
      }).catch(function () {
        ui.toast('浏览器不允许读取剪贴板，请手动粘贴', 'err');
      });
    });

    var copyBtn = el('button', { type: 'button', class: 'pane__btn', title: '复制结果' }, '复制');
    copyBtn.addEventListener('click', function () { ui.copy(output.value); });

    var inputPane = el('section', { class: 'pane' }, [
      el('header', { class: 'pane__head' }, [
        el('h2', { class: 'pane__title', text: opts.inputTitle || '输入' }),
        inputCount,
        pasteBtn
      ]),
      input
    ]);

    var outputPane = el('section', { class: 'pane' }, [
      el('header', { class: 'pane__head' }, [
        el('h2', { class: 'pane__title', text: opts.outputTitle || '输出' }),
        outputCount,
        copyBtn
      ]),
      output
    ]);

    (opts.actions || []).forEach(function (action) {
      actionsSlot.appendChild(ui.btn(action.label, action.onClick, {
        primary: action.primary,
        title: action.title
      }));
    });

    container.appendChild(el('div', { class: 'toolbar' }, [optionsSlot, actionsSlot]));
    container.appendChild(el('div', { class: 'split' }, [inputPane, outputPane]));
    container.appendChild(status);

    function countLabel(value) {
      return value ? util.num(value.length) + ' 字符' : '';
    }

    function syncCounts() {
      inputCount.textContent = countLabel(input.value);
    }

    function run() {
      if (opts.onInput) opts.onInput(input.value);
    }

    var debouncedRun = util.debounce(run, 120);

    input.addEventListener('input', function () {
      syncCounts();
      debouncedRun();
    });

    input.addEventListener('keydown', function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        run();
      }
    });

    syncCounts();

    return {
      input: input,
      output: output,
      options: optionsSlot,
      actions: actionsSlot,
      setInput: function (text) { input.value = text == null ? '' : String(text); syncCounts(); },
      getInput: function () { return input.value; },
      setOutput: function (text) {
        var value = text == null ? '' : String(text);
        output.value = value;
        outputCount.textContent = countLabel(value);
      },
      setStatus: function (message, kind) {
        status.textContent = message || '';
        status.className = 'status' + (kind ? ' status--' + kind : '');
      },
      run: run,
      addAction: function (btn) { actionsSlot.appendChild(btn); return btn; }
    };
  };

  /* ================================================================ 首页 */

  function cardNode(tool) {
    var category = registry.category(tool.category);
    return el('a', {
      class: 'card',
      href: router.serialize(tool.id),
      dataset: { id: tool.id }
    }, [
      el('span', { class: 'card__cat', text: category ? category.name : '' }),
      el('h3', { class: 'card__title', text: tool.name }),
      el('p', { class: 'card__desc', text: tool.summary || '' })
    ]);
  }

  function renderHome() {
    dom.view.innerHTML = '';
    var tools = registry.tools();
    var used = registry.usedCategories();
    var searching = !!state.q;

    if (!searching && !state.cat) {
      dom.view.appendChild(el('section', { class: 'hero' }, [
        el('h1', { class: 'hero__title', text: '我的工具' }),
        el('p', { class: 'hero__sub', text: '编码解码、文本处理、开发调试……全部在浏览器本地完成，输入不会离开这台机器。' }),
        el('div', { class: 'hero__meta' }, [
          el('span', { class: 'chip', text: tools.length + ' 个工具' }),
          el('span', { class: 'chip', text: used.length + ' 个分类' }),
          el('span', { class: 'chip chip--ok', text: '离线可用 · 双击即开' })
        ])
      ]));
    }

    if (searching || state.cat) {
      var matched = searching ? registry.search(state.q) : registry.byCategory(state.cat);
      if (!matched.length) {
        dom.view.appendChild(el('div', { class: 'empty' }, [
          el('div', { class: 'empty__title', text: searching ? '没有匹配的工具' : '这个分类还空着' }),
          el('div', { text: searching ? '换个关键词，或按 Esc 清空搜索。' : '等它被加进来。' })
        ]));
        return;
      }
      if (searching) {
        dom.view.appendChild(el('div', { class: 'group__title' }, [
          document.createTextNode('「' + state.q + '」的搜索结果'),
          el('span', { class: 'group__count', text: matched.length + ' 个' })
        ]));
        dom.view.appendChild(el('div', { class: 'cards' }, matched.map(cardNode)));
        return;
      }
      var only = registry.category(state.cat);
      dom.view.appendChild(el('section', { class: 'group' }, [
        el('h2', { class: 'group__title' }, [
          document.createTextNode(only ? only.name : ''),
          el('span', { class: 'group__count', text: matched.length })
        ]),
        el('div', { class: 'cards' }, matched.map(cardNode))
      ]));
      return;
    }

    used.forEach(function (category) {
      var items = registry.byCategory(category.id);
      if (!items.length) return;
      dom.view.appendChild(el('section', { class: 'group' }, [
        el('h2', { class: 'group__title' }, [
          document.createTextNode(category.name),
          el('span', { class: 'group__count', text: items.length })
        ]),
        el('div', { class: 'cards' }, items.map(cardNode))
      ]));
    });
  }

  /* ================================================================ 工具页 */

  function teardown() {
    if (typeof cleanupFn === 'function') {
      try { cleanupFn(); } catch (err) { console.error('[tool] 清理失败', err); }
    }
    cleanupFn = null;
  }

  /* 公用电脑：页面卸载（含进 bfcache）前主动清掉所有用户输入与工具内存，
   * 不向 localStorage 写任何东西，浏览器即使做表单恢复也拿不到内容。 */
  function scrubSensitive() {
    teardown();
    if (dom.view) {
      var fields = dom.view.querySelectorAll('textarea, input, select');
      for (var i = 0; i < fields.length; i++) {
        try { fields[i].value = ''; } catch (err) { /* ignore */ }
      }
      dom.view.innerHTML = '';
    }
    if (dom.search) dom.search.value = '';
    if (dom.paletteInput) dom.paletteInput.value = '';
    state.q = '';
    state.cat = '';
    closePalette();
  }

  function renderTool(route) {
    var tool = registry.tool(route.path);
    if (!tool) {
      dom.view.innerHTML = '';
      document.title = '没有这个工具 · 我的工具';
      dom.view.appendChild(el('div', { class: 'empty' }, [
        el('div', { class: 'empty__title', text: '没有找到这个工具' }),
        el('div', { text: '地址里的工具 id 是「' + route.path + '」，可能已经改名或删除了。' })
      ]));
      dom.view.appendChild(el('div', { class: 'group', style: { textAlign: 'center' } }, [
        el('a', { class: 'btn', href: '#/' }, '回到全部工具')
      ]));
      return;
    }

    var category = registry.category(tool.category);
    dom.view.innerHTML = '';
    document.title = tool.name + ' · 我的工具';

    dom.view.appendChild(el('header', { class: 'tool__head' }, [
      el('nav', { class: 'crumbs' }, [
        el('a', { class: 'crumb', href: '#/' }, '全部工具'),
        el('span', { class: 'crumb__sep' }, '/'),
        el('a', { class: 'crumb', href: router.serialize('', { cat: tool.category }) }, category ? category.name : '')
      ]),
      el('h1', { class: 'tool__title', text: tool.name }),
      el('p', { class: 'tool__sub', text: tool.summary || '' })
    ]));

    var body = el('div', { class: 'tool__body' });
    dom.view.appendChild(body);

    try {
      cleanupFn = tool.render(body, {
        params: route.params,
        toast: ui.toast,
        copy: ui.copy,
        navigate: router.navigate,
        workbench: function (opts) { return ui.workbench(body, opts); }
      }) || null;
    } catch (err) {
      console.error('[tool] ' + tool.id + ' 渲染失败', err);
      body.appendChild(el('div', { class: 'alert alert--err' }, '工具加载失败：' + (err && err.message ? err.message : err)));
    }

    global.scrollTo(0, 0);
  }

  /* ================================================================ 导航 / 渲染 */

  function navItem(label, count, categoryId) {
    var btn = el('button', {
      type: 'button',
      class: 'nav__item',
      dataset: { cat: categoryId || '' }
    }, [
      el('span', { text: label }),
      el('span', { class: 'nav__count', text: count })
    ]);

    btn.addEventListener('click', function () {
      closeNav();
      router.navigate('', { cat: categoryId || '', q: state.q });
    });

    return btn;
  }

  function buildNav() {
    dom.nav.innerHTML = '';
    dom.nav.appendChild(el('div', { class: 'nav__title', text: '分类' }));
    dom.nav.appendChild(navItem('全部工具', registry.tools().length, ''));
    registry.usedCategories().forEach(function (category) {
      dom.nav.appendChild(navItem(category.name, registry.byCategory(category.id).length, category.id));
    });
  }

  function updateNav() {
    var items = dom.nav.querySelectorAll('.nav__item');
    for (var i = 0; i < items.length; i++) {
      var cat = items[i].dataset.cat || '';
      items[i].classList.toggle('is-active', !routeState.path && cat === state.cat);
    }
  }

  function render(route) {
    routeState = route;
    state.q = route.params.q || '';
    state.cat = route.params.cat || '';

    teardown();
    if (dom.search && document.activeElement !== dom.search) dom.search.value = state.q;
    updateNav();
    closeNav();

    if (!route.path) {
      document.title = '我的工具';
      renderHome();
    } else {
      renderTool(route);
    }
  }

  /* ================================================================ 主题 / 侧栏 */

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    if (dom.themeBtn) {
      // 用内联 SVG 而不是 ☾/☀ 字符：字符在不同系统字体下粗细不一，浅色主题里几乎看不见
      dom.themeBtn.innerHTML = theme === 'dark'
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.4M12 19v2.4M4.6 12H2.2M21.8 12h-2.4M6.1 6.1 4.4 4.4M19.6 19.6l-1.7-1.7M17.9 6.1l1.7-1.7M4.4 19.6l1.7-1.7"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.4A8.6 8.6 0 0 1 9.6 3.5a8.7 8.7 0 1 0 10.9 10.9Z"/></svg>';
      dom.themeBtn.setAttribute('aria-label', theme === 'dark' ? '切换到浅色主题' : '切换到深色主题');
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0e1218' : '#ffffff');
  }

  function openNav() {
    dom.app.classList.add('nav-open');
    dom.scrim.hidden = false;
  }

  function closeNav() {
    if (!dom.app) return;
    dom.app.classList.remove('nav-open');
    if (dom.scrim) dom.scrim.hidden = true;
  }

  /* ================================================================ 命令面板 */

  function renderPalette(query) {
    var items = registry.search(query);
    palette.items = items;
    if (palette.index >= items.length) palette.index = Math.max(0, items.length - 1);

    dom.paletteList.innerHTML = '';
    if (!items.length) {
      dom.paletteList.appendChild(el('li', { class: 'palette__empty', text: '没有匹配的工具' }));
      return;
    }

    items.forEach(function (tool, index) {
      var category = registry.category(tool.category);
      var li = el('li', {
        class: 'palette__item' + (index === palette.index ? ' is-active' : ''),
        dataset: { index: index }
      }, [
        el('span', { text: tool.name }),
        el('small', { text: category ? category.name : '' })
      ]);
      li.addEventListener('click', function () { goTool(tool.id); });
      li.addEventListener('mousemove', function () {
        if (palette.index === index) return;
        palette.index = index;
        highlightPalette();
      });
      dom.paletteList.appendChild(li);
    });
  }

  function highlightPalette() {
    var nodes = dom.paletteList.querySelectorAll('.palette__item');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].classList.toggle('is-active', i === palette.index);
      if (i === palette.index && nodes[i].scrollIntoView) {
        nodes[i].scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function openPalette() {
    palette.open = true;
    palette.index = 0;
    dom.palette.hidden = false;
    dom.paletteInput.value = '';
    renderPalette('');
    dom.paletteInput.focus();
  }

  function closePalette() {
    palette.open = false;
    dom.palette.hidden = true;
  }

  function goTool(id) {
    closePalette();
    router.navigate(id);
  }

  function movePalette(step) {
    if (!palette.items.length) return;
    var total = palette.items.length;
    palette.index = (palette.index + step + total) % total;
    highlightPalette();
  }

  function activatePalette() {
    var tool = palette.items[palette.index];
    if (tool) goTool(tool.id);
  }

  /* ================================================================ 事件绑定 */

  function bind() {
    dom.themeBtn.addEventListener('click', function () {
      applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    });

    dom.paletteBtn.addEventListener('click', openPalette);
    dom.menuBtn.addEventListener('click', openNav);
    dom.navCloseBtn.addEventListener('click', closeNav);
    dom.scrim.addEventListener('click', closeNav);

    // 横屏或平板放大到桌面断点后，侧栏恢复常驻，顺手收回抽屉状态
    var desktopQuery = global.matchMedia('(min-width: 961px)');
    if (desktopQuery.addEventListener) desktopQuery.addEventListener('change', closeNav);
    else if (desktopQuery.addListener) desktopQuery.addListener(closeNav);

    dom.search.addEventListener('input', function () {
      state.q = dom.search.value;
      if (routeState.path) {
        router.navigate('', { q: state.q, cat: state.cat }, true);
      } else {
        renderHome();
      }
    });

    dom.search.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        dom.search.value = '';
        state.q = '';
        router.navigate('', { cat: state.cat }, true);
        dom.search.blur();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        router.navigate('', { q: state.q, cat: state.cat }, true);
      }
    });

    dom.paletteInput.addEventListener('input', function () {
      palette.index = 0;
      renderPalette(dom.paletteInput.value);
    });

    dom.palette.addEventListener('click', function (event) {
      if (event.target.dataset && event.target.dataset.close) closePalette();
    });

    document.addEventListener('keydown', function (event) {
      var combo = (event.ctrlKey || event.metaKey) && (event.key === 'k' || event.key === 'K');
      if (combo) {
        event.preventDefault();
        palette.open ? closePalette() : openPalette();
        return;
      }

      if (event.key === 'Escape') {
        if (palette.open) { event.preventDefault(); closePalette(); return; }
        closeNav();
      }

      if (palette.open) {
        if (event.key === 'ArrowDown') { event.preventDefault(); movePalette(1); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); movePalette(-1); }
        else if (event.key === 'Enter') { event.preventDefault(); activatePalette(); }
        return;
      }

      var tag = (event.target && event.target.tagName) || '';
      var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (event.key === '/' && !typing) {
        event.preventDefault();
        dom.search.focus();
        dom.search.select();
      }
    });
  }

  /* ================================================================ 启动 */

  ui.init = function () {
    dom.app = document.getElementById('app');
    dom.sidebar = document.getElementById('sidebar');
    dom.nav = document.getElementById('nav');
    dom.view = document.getElementById('view');
    dom.search = document.getElementById('searchInput');
    dom.scrim = document.getElementById('scrim');
    dom.themeBtn = document.getElementById('themeBtn');
    dom.paletteBtn = document.getElementById('paletteBtn');
    dom.menuBtn = document.getElementById('menuBtn');
    dom.navCloseBtn = document.getElementById('navCloseBtn');
    dom.palette = document.getElementById('palette');
    dom.paletteInput = document.getElementById('paletteInput');
    dom.paletteList = document.getElementById('paletteList');
    dom.toast = document.getElementById('toast');

    if (!dom.view) {
      console.error('[ui] 页面缺少 #view 容器');
      return;
    }

    applyTheme(currentTheme());
    buildNav();
    bind();
    router.start(render);

    global.addEventListener('pagehide', scrubSensitive);
    global.addEventListener('pageshow', function (event) {
      if (event.persisted) render(router.parse(global.location.hash));
    });
  };
})(window);
