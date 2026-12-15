const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
global.window = dom.window; global.document = dom.window.document; global.navigator = dom.window.navigator; global.MutationObserver = dom.window.MutationObserver;
global.DocumentFragment = dom.window.DocumentFragment;
global.Event = dom.window.Event;
global.CustomEvent = dom.window.CustomEvent;
global.NodeFilter = dom.window.NodeFilter;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.Node = dom.window.Node;
global.Element = dom.window.Element;
global.HTMLElement = dom.window.HTMLElement;
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
global.IntersectionObserver = class {
  observe() {}
  disconnect() {}
};
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
global.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = require('react-dom/client');
const { act } = require('react-dom/test-utils');
const { ThemeProvider } = require('styled-components');
const { lightTheme } = require('@strapi/design-system');
const themed = child => React.createElement(ThemeProvider, { theme: lightTheme }, child);
const originalLoad = Module._load;
let rawProps;
const requests = [];
const notifications = [];
const toggleNotification = (notification) => notifications.push(notification);
let accountId = 17;
let configuredServices = [];
const manifestRequests = [];
let model = 'api::article.article';
let routeParams = {};
const post = async (path, body) => {
  requests.push({ path, body });
  return { data: { id: 'c1443027-a139-46c6-9517-330ab2e3a42d' } };
};
let readResult = async () => ({ data: { fixedSource: '<div />', changes: [] } });
const get = async (path) => {
  if (path === '/mdx/pr-components?service=portal&pr=13534') return { data: { PreviewCard: [] } };
  if (path === '/mdx/services') return { data: configuredServices };
  if (path.startsWith('/mdx/collection-service/')) {
    return { data: { hasMdx: true, schemaService: 'help', viewService: 'portal' } };
  }
  requests.push({ path });
  return readResult();
};
Module._load = function(request, parent, isMain) {
  if (request === '@paulislava/mdx-editor') return { Editor: props => {
    rawProps = props;
    return React.createElement('div', null,
      React.createElement('label', { htmlFor: props.name }, props.label),
      React.createElement('div', { className: 'cm-content', contentEditable: true, suppressContentEditableWarning: true }, props.value),
    );
  } };
  if (request === '@strapi/strapi/admin') return {
    useFetchClient: () => ({ post, get }),
    getFetchClient: () => ({ get }),
    useAuth: (_name, select) => select({ user: { id: accountId } }),
    useNotification: () => ({ toggleNotification }),
  };
  if (request === 'react-router-dom') return { useParams: () => ({ slug: model, ...routeParams }) };
  if (request === '../ErrorBoundary') return { ErrorBoundary: ({ children }) => children };
  return originalLoad.apply(this, arguments);
};
for (const ext of ['.ts', '.tsx']) Module._extensions[ext] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText, filename);
};
global.fetch = async (url) => {
  if (url.startsWith('/mdx/components')) {
    manifestRequests.push(url);
    return { ok: true, json: async () => url.includes('service=') ? { [url.split('=')[1]]: [] } : {} };
  }
  return { ok: true, json: async () => [] };
};
const Editor = require('../admin/src/components/Editor/Editor.tsx').default;
test('uses current form callback after failed save and rerender', async () => {
  const calls = []; const container = document.createElement('div'); const root = createRoot(container);
  const attribute = { type: 'richtext' };
  const props = { name: 'Content', label: 'Content', attribute, value: 'old', onChange: event => calls.push(['old', event.target.value]) };
  await act(async () => root.render(themed(React.createElement(Editor, props))));
  await act(async () => root.render(themed(React.createElement(Editor, { ...props, onChange: event => calls.push(['current', event.target.value]) }))));
  await act(async () => rawProps.onChange({ target: { value: 'unsaved text' } }));
  assert.deepEqual(calls, [['current', 'unsaved text']]);
  await act(async () => root.unmount());
});

test('autofix submits both variants through the authenticated Strapi client', async () => {
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(themed(React.createElement(Editor, {
    name: 'Content', attribute: { type: 'richtext' }, onChange() {},
  }))));
  const error = { message: 'Unclosed tag', line: 1 };
  const expected = { fixedSource: '<div />', changes: [] };
  assert.deepEqual(await rawProps.autoFixAdapter.fix('<div>', [error]), expected);
  assert.deepEqual(await rawProps.autoFixAdapter.fixError('<div>', error), expected);
  assert.deepEqual(requests, [
    { path: '/mdx/autofix', body: { source: '<div>', errors: [error], background: true } },
    { path: '/mdx/autofix/c1443027-a139-46c6-9517-330ab2e3a42d' },
    { path: '/mdx/autofix', body: { source: '<div>', singleError: error, background: true } },
    { path: '/mdx/autofix/c1443027-a139-46c6-9517-330ab2e3a42d' },
  ]);
  await act(async () => root.unmount());
});


test('Strapi reports a readable error when the gateway returns non-JSON', async () => {
  const root = createRoot(document.createElement('div'));
  const getResult = readResult;
  try {
    readResult = async () => { throw new SyntaxError('Unexpected token < in the gateway response'); };
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    await assert.rejects(rawProps.autoFixAdapter.fix('<div>'), /Стенд не вернул ответ автоисправления/);
    assert.equal(rawProps.renderAutoFixError, undefined);
  } finally {
    readResult = getResult;
    await act(async () => root.unmount());
  }
});

test('MDX field uses Strapi label once and associates it with the editor', async () => {
  const { ThemeProvider } = require('styled-components');
  const { lightTheme, darkTheme } = require('@strapi/design-system');
  for (const theme of [lightTheme, darkTheme]) {
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => root.render(React.createElement(ThemeProvider, { theme }, React.createElement(Editor, {
      name: 'Content', label: 'MDX', attribute: { type: 'richtext' }, onChange() {},
    }))));
    const labels = [...container.querySelectorAll('label')].filter((node) => node.textContent.trim() === 'MDX');
    assert.equal(labels.length, 1);
    assert.ok(labels[0].className, 'Strapi label has theme typography');
    assert.equal(container.querySelector('.cm-content').getAttribute('aria-labelledby'), labels[0].id);
    await act(async () => root.unmount()); container.remove();
  }
});

test('Strapi enables the visual mode for its MDX field', async () => {
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'MDX', label: 'Содержимое', attribute: { type: 'richtext' }, onChange() {},
    }))));
    assert.equal(rawProps.visualModeEnabled, true);
  } finally {
    await act(async () => root.unmount());
  }
});

test('Strapi displays new attribute validation errors with a cancel and an apply action', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const calls = [];
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'MDX', attribute: { type: 'richtext' }, onChange() {},
    }))));
    const Confirm = rawProps.attributeControls.confirmValidation;
    await act(async () => root.render(themed(React.createElement(Confirm, {
      errors: [{ message: 'Неизвестный тон Badge', line: 3 }],
      sourceMode: false,
      onCancel: () => calls.push('cancel'),
      onContinue: () => calls.push('apply'),
    }))));
    const dialog = document.querySelector('[role="alertdialog"]');
    assert.ok(dialog);
    assert.match(dialog.textContent, /Строка 3.*Неизвестный тон Badge/);
    const buttons = [...dialog.querySelectorAll('button')];
    assert.deepEqual(buttons.map(button => button.textContent), ['Вернуться к правкам', 'Всё равно применить']);
    await act(async () => buttons[1].click());
    assert.ok(calls.includes('apply'));
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('background status is polled until the result is available without restarting autofix', async () => {
  const root = createRoot(document.createElement('div'));
  const previous = readResult;
  const firstCall = requests.length;
  let pending = true;
  try {
    readResult = async () => {
      if (!pending) return previous();
      pending = false;
      return { data: { status: 'pending' } };
    };
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'MDX', attribute: { type: 'richtext' }, onChange() {},
    }))));
    assert.deepEqual(await rawProps.autoFixAdapter.fix('<div>'), { fixedSource: '<div />', changes: [] });
    const calls = requests.slice(firstCall);
    assert.equal(calls.filter(({ body }) => body?.background === true).length, 1);
    assert.equal(calls.filter(({ path }) => path.startsWith('/mdx/autofix/')).length, 2);
  } finally {
    readResult = previous;
    await act(async () => root.unmount());
  }
});

test('the last choice is scoped to the admin account, collection and field and takes priority over configuration', async () => {
  window.localStorage.clear();
  let root = createRoot(document.createElement('div'));
  const render = async (name = 'Content', options = {}) => {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name, attribute: { type: 'richtext', options }, onChange() {},
    }))));
    return rawProps.defaultVisualMode;
  };
  try {
    assert.equal(await render(), true);
    await act(async () => rawProps.onVisualModeChange(false));
    await act(async () => root.unmount());
    root = createRoot(document.createElement('div'));
    assert.equal(await render('Content', { defaultEditor: 'visual' }), false);
    assert.equal(await render('Other'), true);
    assert.equal(await render('Other', { defaultEditor: 'mdx' }), false);
    model = 'api::news.news';
    assert.equal(await render(), true);
    model = 'api::article.article';
    accountId = 18;
    assert.equal(await render(), true);
  } finally {
    accountId = 17;
    model = 'api::article.article';
    window.localStorage.clear();
    await act(async () => root.unmount());
  }
});

test('Content View default overrides the Content-Type Builder default without replacing a personal choice', async () => {
  window.localStorage.clear();
  const root = createRoot(document.createElement('div'));
  try {
    const render = async () => act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', defaultEditor: 'visual',
      attribute: { type: 'richtext', options: { defaultEditor: 'mdx' } }, onChange() {},
    }))));
    await render();
    assert.equal(rawProps.defaultVisualMode, true);
    await act(async () => rawProps.onVisualModeChange(false));
    await render();
    assert.equal(rawProps.defaultVisualMode, false);
  } finally {
    await act(async () => root.unmount());
    window.localStorage.clear();
  }
});

test('Content-Type Builder registers an editor choice without setting a default MDX document', () => {
  const plugin = require('../admin/src/index.ts').default;
  let field;
  plugin.register({ registerPlugin() {}, customFields: { register: value => { field = value; } } });
  const editorOption = field.options?.base?.find(option => option.name === 'options.defaultEditor');
  assert.ok(editorOption, 'В Content-Type Builder должно быть поле выбора редактора');
  assert.equal(editorOption.defaultValue, 'visual');
  assert.equal(editorOption.type, 'mdx-editor-mode-select');
});

test('multiple services switch both preview and manifest and restore a personal selection', async () => {
  configuredServices = [
    { id: 'help', label: 'Помощь', storybookUrl: 'https://help.example/story' },
    { id: 'portal', label: 'Портал', storybookUrl: 'https://portal.example/story' },
  ];
  window.localStorage.clear();
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root = createRoot(container);
  const render = () => act(async () => root.render(themed(React.createElement(Editor, {
    name: 'Content', attribute: { type: 'richtext', options: { defaultService: 'portal' } },
    defaultService: 'help', onChange: () => assert.fail('Выбор сервиса не должен менять MDX'),
  }))));
  try {
    await render();
    assert.equal(rawProps.previewUrl, 'https://help.example/story');
    assert.deepEqual(rawProps.components, { help: [] });
    assert.ok(rawProps.toolbarActions);
    const select = () => rawProps.toolbarActions.props.children[1];
    await act(async () => select().props.onChange('portal'));
    assert.equal(rawProps.previewUrl, 'https://portal.example/story');
    assert.deepEqual(rawProps.components, { portal: [] });
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    assert.equal(rawProps.previewUrl, 'https://portal.example/story');
    assert.ok(manifestRequests.includes('/mdx/components?service=portal'));
    await act(async () => select().props.onChange('__all__'));
    assert.equal(select().props.value, '__all__');
    assert.equal(rawProps.previewUrl, 'https://help.example/story');
    assert.deepEqual(rawProps.components, { help: [] });
  } finally {
    await act(async () => root.unmount());
    container.remove();
    window.localStorage.clear();
    configuredServices = [];
  }
});

test('legacy and single-service configurations do not render a service choice', async () => {
  const root = createRoot(document.createElement('div'));
  const render = (name) => act(async () => root.render(themed(React.createElement(Editor, {
    key: name, name, attribute: { type: 'richtext' }, onChange() {},
  }))));
  try {
    await render('legacy');
    assert.equal(rawProps.toolbarActions, undefined);
    configuredServices = [{ id: 'help', label: 'Помощь', storybookUrl: 'https://help.example/story' }];
    await render('single');
    assert.equal(rawProps.toolbarActions, undefined);
    assert.equal(rawProps.previewUrl, 'https://help.example/story');
  } finally {
    configuredServices = [];
    await act(async () => root.unmount());
  }
});

test('Content-Type Builder attaches the conditional service picker to the MDX schema option', () => {
  const plugin = require('../admin/src/index.ts').default;
  let field;
  const pickers = new Map();
  plugin.register({ registerPlugin() {}, customFields: { register: value => { field = value; } } });
  plugin.bootstrap({
    getPlugin: () => ({ apis: { forms: { components: { add: entry => pickers.set(entry.id, entry.component) } } } }),
  });
  const serviceOption = field.options.base.find(option => option.name === 'options.defaultService');
  assert.ok(serviceOption);
  assert.equal(typeof pickers.get(serviceOption.type), 'function');
  assert.equal(typeof pickers.get('mdx-editor-mode-select'), 'function');
});

test('Content-Type Builder shows the MDX service for single and collection types when several services are configured', async () => {
  const plugin = require('../admin/src/index.ts').default;
  const inputs = new Map();
  let contentTypeForm;
  plugin.bootstrap({
    getPlugin: id => id === 'content-type-builder' ? { apis: { forms: {
      components: { add: entry => inputs.set(entry.id, entry.component) },
      extendContentType: extension => { contentTypeForm = extension.form; },
    } } } : undefined,
  });
  assert.ok(contentTypeForm, 'Content-Type Builder должен расширить настройки типа контента');

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    for (const kind of ['singleType', 'collectionType']) {
      configuredServices = [
        { id: 'gigachat-help', label: 'Помощь', storybookUrl: 'https://help.example/story' },
        { id: 'gigachat-blog', label: 'Блог', storybookUrl: 'https://blog.example/story' },
      ];
      const input = contentTypeForm.advanced({ data: { kind } }).find(
        entry => entry.name === 'pluginOptions.mdx.service',
      );
      assert.ok(input);
      assert.equal(input.intlLabel.defaultMessage, 'Сервис MDX');
      const Picker = inputs.get(input.type);
      assert.equal(typeof Picker, 'function');
      const changes = [];
      await act(async () => root.render(themed(React.createElement(Picker, {
        key: kind, name: input.name, value: 'gigachat-help', onChange: event => changes.push(event),
      }))));
      assert.equal(container.querySelector('label')?.textContent, 'Сервис MDX');
      const trigger = container.querySelector('[role="combobox"]');
      assert.equal(trigger?.textContent.trim(), 'gigachat-help (Помощь)');
      const choose = async (label) => {
        await act(async () => trigger.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
        const option = [...document.querySelectorAll('[role="option"]')].find(
          item => item.textContent.trim() === label,
        );
        assert.ok(option);
        await act(async () => option.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      };
      await choose('gigachat-blog (Блог)');
      await choose('По умолчанию');
      assert.deepEqual(changes.map(({ target }) => target), [
        { name: 'pluginOptions.mdx.service', value: 'gigachat-blog', type: 'select' },
        { name: 'pluginOptions.mdx.service', value: null, type: 'select' },
      ]);
      await act(async () => root.render(themed(React.createElement(Picker, {
        key: kind, name: input.name, onChange() {},
      }))));
      assert.equal(container.querySelector('[role="combobox"]')?.textContent.trim(), 'По умолчанию');
      configuredServices = [configuredServices[0]];
      await act(async () => root.render(themed(React.createElement(Picker, {
        key: `${kind}-one-service`, name: input.name, onChange() {},
      }))));
      assert.equal(container.querySelector('[role="combobox"]'), null);
    }
  } finally {
    configuredServices = [];
    await act(async () => root.unmount());
    container.remove();
  }
});

test('Strapi provides an icon-only design-system heading dropdown to the visual editor', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    assert.equal(typeof rawProps.renderHeadingSelect, 'function');
    const select = rawProps.renderHeadingSelect({
      value: 2,
      disabled: false,
      options: [{ value: 0, label: 'Абзац' }, { value: 2, label: 'Заголовок 2' }],
      onChange() {},
    });
    const { Field } = require('@strapi/design-system');
    await act(async () => root.render(themed(React.createElement(Field.Root, { name: 'Content', id: 'Content' }, React.createElement(Field.Label, null, 'Содержимое'), select))));
    const trigger = container.querySelector('[role="combobox"]');
    assert.ok(trigger?.querySelector('svg'));
    assert.equal(trigger.textContent.trim(), '2');
    assert.match(trigger.getAttribute('aria-label'), /Заголовок 2/);
    const labelledBy = trigger.getAttribute('aria-labelledby');
    assert.ok(!labelledBy || !labelledBy.split(' ').some(id => document.getElementById(id)?.textContent.includes('Содержимое')));
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('Strapi renders current MDX errors and corrects an individual diagnostic from its modal', async () => {
  const { DesignSystemProvider } = require('@strapi/design-system');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    const errors = [{ message: 'Проверьте закрывающий тег', line: 3, column: 6 }];
    const calls = [];
    await act(async () => root.render(React.createElement(DesignSystemProvider, { theme: lightTheme }, rawProps.renderErrorsDialog({
      errors, canFix: true, fixIcon: React.createElement('svg'),
      onFix(error) { calls.push(error); },
      onFixAll() { calls.push('all'); },
      onClose() {},
    }))));
    const modal = document.querySelector('[role="dialog"]');
    assert.match(modal.textContent, /Ошибки MDX/);
    assert.match(modal.textContent, /Строка 3, столбец 6/);
    const single = [...modal.querySelectorAll('button')].find(button => button.textContent.includes('Исправить ошибку 1'));
    assert.ok(single?.querySelector('svg'));
    await act(async () => single.click());
    const all = [...modal.querySelectorAll('button')].find(button => button.textContent === 'Исправить все');
    await act(async () => all.click());
    assert.deepEqual(calls, [errors[0], 'all']);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('Strapi uses a wrapping text field for a long JSX attribute', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const url = 'https://example.test/' + 'a'.repeat(240);
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    await act(async () => root.render(themed(rawProps.attributeControls.input({
      id: 'src', label: 'src', type: 'text', value: url, onChange() {},
    }))));
    const field = container.querySelector('textarea[aria-label="src"]');
    assert.ok(field);
    assert.equal(field.value, url);
    assert.equal(field.wrap, 'soft');
    assert.equal(getComputedStyle(field).minHeight, '5.4rem');
  } finally {
    await act(async () => root.unmount());
  }
});

test('Strapi uses a single-line component name and a normal button to dismiss edit errors', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  let dismissed = false;
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    const controls = rawProps.attributeControls;
    await act(async () => root.render(themed(controls.input({
      id: 'component-name', label: 'Название компонента', type: 'text',
      multiline: false, value: 'Проверка подписки', onChange() {},
    }))));
    assert.equal(container.querySelector('input[aria-label="Название компонента"]')?.value, 'Проверка подписки');
    await act(async () => root.render(themed(controls.closeButton(() => { dismissed = true; }))));
    const close = container.querySelector('button');
    assert.equal(close.textContent, 'Закрыть');
    await act(async () => close.click());
    assert.equal(dismissed, true);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('Strapi omits the dropdown when no predefined attributes are available', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const calls = [];
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    const props = {
      id: 'add-attribute', label: 'Добавить атрибут', onChange: (name) => calls.push(name),
    };
    const Add = rawProps.attributeControls.add;
    await act(async () => root.render(themed(React.createElement(Add, { ...props, options: [] }))));
    assert.ok(!container.querySelector('[role="combobox"]'));
    const input = container.querySelector('input[aria-label="Добавить атрибут"]');
    assert.ok(input);
    assert.ok(container.querySelector('button').disabled);
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setValue.call(input, 'data-custom');
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    await act(async () => container.querySelector('button').click());
    assert.deepEqual(calls, ['data-custom']);
    assert.equal(input.value, '');
    await act(async () => root.render(themed(React.createElement(Add, {
      ...props, options: [{ value: 'variant', label: 'Вариант' }],
    }))));
    assert.ok(container.querySelector('[role="combobox"]'));
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('Strapi clears the attribute search after selecting an option or creating a custom name', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const calls = [];
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    await act(async () => root.render(themed(React.createElement(rawProps.attributeControls.add, {
      id: 'add-attribute-combo', label: 'Добавить атрибут', onChange: (name) => calls.push(name),
      options: [{ value: 'tone', label: 'Тон' }, { value: 'width', label: 'Ширина' }],
    }))));
    const input = container.querySelector('input[role="combobox"]');
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    for (const [query, text] of [['tone', 'tone'], ['data-qa', 'Добавить «data-qa»']]) {
      await act(async () => {
        input.focus();
        setter.call(input, query);
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        input.dispatchEvent(new dom.window.KeyboardEvent('keyup', { key: 'a', bubbles: true }));
      });
      const option = Array.from(document.querySelectorAll('[role="option"]')).find((item) => item.textContent === text);
      assert.ok(option, text);
      if (query === 'tone') assert.equal(option.title, 'Тон');
      await act(async () => option.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true })));
      assert.equal(input.value, '');
    }
    assert.deepEqual(calls, ['tone', 'data-qa']);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('Strapi uses its design-system Alert for attribute form errors', async () => {
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    const alert = rawProps.attributeControls.alert?.('Атрибут tone уже есть', () => {});
    assert.equal(alert?.type, require('@strapi/design-system').Alert);
    assert.equal(alert.props.variant, 'danger');
  } finally {
    await act(async () => root.unmount());
  }
});

test('a registered relation provider gets the document ID from the native fragment action', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const plugin = require('../admin/src/index.ts').default;
  const opened = [];
  let definition;
  plugin.register({ registerPlugin(value) { definition = value; }, customFields: { register() {} } });
  try {
    const field = () => themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }));
    await act(async () => root.render(field()));
    assert.equal(rawProps.renderFragmentAction, undefined);
    assert.equal(typeof definition.apis?.setFragmentRelationProvider, 'function');
    definition.apis.setFragmentRelationProvider(({ children }) => children((id) => opened.push(id)));
    await act(async () => root.render(field()));
    const action = rawProps.renderFragmentAction({ title: 'Запись', documentId: 'fragment-doc' });
    assert.equal(action.type, require('@strapi/design-system').IconButton);
    const { DesignSystemProvider } = require('@strapi/design-system');
    await act(async () => root.render(React.createElement(DesignSystemProvider, { theme: lightTheme }, action)));
    await act(async () => container.querySelector('button').click());
    assert.deepEqual(opened, ['fragment-doc']);
  } finally {
    definition.apis?.setFragmentRelationProvider(undefined);
    await act(async () => root.unmount());
    container.remove();
  }
});

test('saving a fragment relation refreshes the parent preview catalogue past a stale request', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const plugin = require('../admin/src/index.ts').default;
  const originalFetch = global.fetch;
  const oldFragment = { documentId: 'fragment-doc', Title: 'Фрагмент', Content: 'Старый MDX' };
  const newFragment = { ...oldFragment, Content: 'Новый MDX' };
  const source = '{/* mdx-fragment:fragment-doc */}';
  let definition;
  let onSaved;
  let respondToStaleRequest;
  let requests = 0;
  const response = (fragment) => ({ ok: true, json: async () => [fragment] });
  global.fetch = (url, options) => {
    if (url !== '/mdx/fragments') return originalFetch(url, options);
    requests += 1;
    if (requests === 2) return new Promise((resolve) => { respondToStaleRequest = resolve; });
    return Promise.resolve(response(requests === 1 ? oldFragment : newFragment));
  };
  plugin.register({ registerPlugin(value) { definition = value; }, customFields: { register() {} } });
  definition.apis.setFragmentRelationProvider(({ children, onFragmentSaved }) => {
    onSaved = onFragmentSaved;
    return children(() => {});
  });
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, value: source,
      onChange() { assert.fail('Сохранение фрагмента меняет только предпросмотр'); },
    }))));
    assert.equal(rawProps.fragments[0]?.Content, oldFragment.Content);
    await act(async () => window.dispatchEvent(new window.Event('focus')));
    assert.equal(typeof onSaved, 'function');
    await act(async () => onSaved(oldFragment.documentId));
    assert.equal(rawProps.fragments[0]?.Content, newFragment.Content);
    await act(async () => respondToStaleRequest(response(oldFragment)));
    assert.equal(rawProps.fragments[0]?.Content, newFragment.Content);
    assert.equal(rawProps.value, source);
  } finally {
    respondToStaleRequest?.(response(oldFragment));
    global.fetch = originalFetch;
    definition.apis.setFragmentRelationProvider(undefined);
    await act(async () => root.unmount());
  }
});

test('Strapi uses its design-system checkbox for attribute flags', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    let toggled = false;
    const checkbox = rawProps.attributeControls.checkbox({
      checked: false, indeterminate: true, label: 'Флаг: bold',
      onChange() { toggled = true; },
    });
    assert.equal(checkbox.type, require('@strapi/design-system').Checkbox);
    await act(async () => root.render(themed(checkbox)));
    const control = container.querySelector('[role="checkbox"][aria-label="Флаг: bold"]');
    assert.ok(control && !control.disabled);
    assert.equal(control.getAttribute('aria-checked'), 'mixed');
    await act(async () => control.click());
    assert.equal(toggled, true);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('nested MDX inherits the root collection service and updates from the page sidebar', async () => {
  configuredServices = [
    { id: 'help', label: 'Помощь', storybookUrl: 'https://help.example/story' },
    { id: 'portal', label: 'Портал', storybookUrl: 'https://portal.example/story' },
    { id: 'blog', label: 'Блог', storybookUrl: 'https://blog.example/story', defaultStorybook: true },
  ];
  const root = createRoot(document.createElement('div'));
  const plugin = require('../admin/src/index.ts').default;
  let panel;
  plugin.bootstrap({ getPlugin: () => ({ apis: { addEditViewSidePanel: ([item]) => { panel = item; } } }) });
  const field = (options) => themed(React.createElement(Editor, {
    name: 'sections.0.inner.2.Content', attribute: { type: 'richtext', options }, onChange() {},
  }));
  try {
    await act(async () => root.render(field()));
    assert.equal(rawProps.previewUrl, 'https://portal.example/story');
    assert.equal(typeof panel, 'function');
    const { writePageService } = require('../admin/src/components/CollectionService.tsx');
    routeParams = { id: 'create' };
    await act(async () => root.render(field()));
    await act(async () => writePageService(17, model, undefined, 'blog'));
    assert.equal(rawProps.previewUrl, 'https://blog.example/story');
    routeParams = { id: 'existing' };
    await act(async () => root.render(field()));
    assert.equal(rawProps.previewUrl, 'https://portal.example/story');
    await act(async () => writePageService(17, model, 'existing', '__all__'));
    assert.equal(rawProps.previewUrl, 'https://portal.example/story');
    await act(async () => root.render(field({ defaultService: 'help' })));
    assert.equal(rawProps.previewUrl, 'https://help.example/story');
    await act(async () => rawProps.toolbarActions.props.children[1].props.onChange('portal'));
    assert.equal(rawProps.previewUrl, 'https://portal.example/story');
  } finally {
    await act(async () => root.unmount());
    window.localStorage.clear();
    configuredServices = [];
    routeParams = {};
  }
});

test('component insertion uses a Strapi modal with a searchable Strapi combobox', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    const { attributeControls } = rawProps;
    await act(async () => root.render(themed(attributeControls.dialog({
      title: 'Вставить компонент',
      closeLabel: 'Закрыть вставку компонента',
      children: attributeControls.componentPicker({
        options: [{ label: 'Таблица блога', value: 'BlogTable' }],
        onChange: () => assert.fail('Открытие поиска не должно вставлять компонент'),
      }),
      onClose() {},
    }))));
    const modal = document.querySelector('[role="dialog"]');
    assert.ok(modal);
    assert.equal(modal.querySelector('h2').textContent, 'Вставить компонент');
    const search = modal.querySelector('input[role="combobox"]');
    assert.equal(search?.getAttribute('placeholder'), 'Найти компонент');
    assert.equal(modal.querySelector('label').textContent, 'Компонент');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('the attribute modal scrolls at the window edge with the complete form inside', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    await act(async () => root.render(themed(rawProps.attributeControls.dialog({
      title: 'Атрибуты компонента img',
      children: React.createElement('button', { type: 'button' }, 'Применить'),
      onClose() {},
    }))));
    const modal = document.querySelector('[role="dialog"]');
    assert.equal(getComputedStyle(modal).overflowY, 'auto');
    assert.equal(getComputedStyle(modal).paddingInline, '');
    assert.ok(!modal.querySelector('[data-radix-scroll-area-viewport]'));
    assert.ok([...modal.querySelectorAll('button')].some((button) => button.textContent === 'Применить'));
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('personal PR settings affect only the selected service in the current document', async () => {
  routeParams = { id: 'article-with-pr' };
  configuredServices = [
    { id: 'portal', label: 'Портал', storybookUrl: 'https://portal.test', prStorybookUrl: 'https://pr-{pr}-portal-sb.dev.test/iframe.html?id=story' },
    { id: 'help', label: 'Помощь', storybookUrl: 'https://help.test', prStorybookUrl: 'https://pr-{pr}-help-sb.dev.test/iframe.html?id=story' },
  ];
  const root = createRoot(document.createElement('div'));
  const props = { name: 'Content', value: 'draft', attribute: { type: 'richtext' }, onChange: () => assert.fail('PR setting must not change content') };
  const render = () => act(async () => root.render(themed(React.createElement(Editor, props))));
  try {
    await render();
    const { writePageServicePr } = require('../admin/src/components/CollectionService.tsx');
    await act(async () => writePageServicePr(accountId, model, routeParams.id, 'portal', '13534'));
    assert.equal(rawProps.previewUrl, 'https://pr-13534-portal-sb.dev.test/iframe.html?id=story');
    assert.deepEqual(rawProps.components, { PreviewCard: [] });
    await act(async () => rawProps.toolbarActions.props.children[1].props.onChange('help'));
    assert.equal(rawProps.previewUrl, 'https://help.test');
    await act(async () => rawProps.toolbarActions.props.children[1].props.onChange('portal'));
    routeParams = { id: 'another-article' };
    await render();
    assert.equal(rawProps.previewUrl, 'https://portal.test');
    routeParams = { id: 'article-with-pr' };
    accountId += 1;
    await render();
    assert.equal(rawProps.previewUrl, 'https://portal.test');
    accountId -= 1;
    await render();
    assert.equal(rawProps.previewUrl, 'https://pr-13534-portal-sb.dev.test/iframe.html?id=story');
    await act(async () => writePageServicePr(accountId, model, routeParams.id, 'portal', ''));
    assert.equal(rawProps.previewUrl, 'https://portal.test');
  } finally {
    await act(async () => root.unmount());
    routeParams = {};
    configuredServices = [];
    window.localStorage.clear();
  }
});

test('toolbar default inherits the Blog selected on the page, including a legacy all-services choice', async () => {
  const root = createRoot(document.createElement('div'));
  configuredServices = [
    { id: 'portal', label: 'Портал', storybookUrl: 'https://portal.test/' },
    { id: 'blog', label: 'Блог', storybookUrl: 'https://blog.test/' },
  ];
  routeParams = { id: 'inherits-blog' };
  const { writePageService } = require('../admin/src/components/CollectionService.tsx');
  writePageService(accountId, model, routeParams.id, 'blog');
  window.localStorage.setItem(`strapi-mdx:editor:${JSON.stringify([accountId, model, ['Content']])}:service`, '__all__');
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, value: '', onChange() {},
    }))));
    assert.equal(rawProps.toolbarActions.props.children[1].props.value, '__all__');
    assert.equal(rawProps.toolbarActions.props.children[1].props.inheritedService, 'blog');
    assert.equal(rawProps.previewUrl, 'https://blog.test/');
    assert.deepEqual(rawProps.components, { blog: [] });
  } finally {
    await act(async () => root.unmount());
    window.localStorage.clear();
    configuredServices = [];
    routeParams = {};
  }
});

test('enum attribute control searches labels and supports typed strings only when enabled', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const changes = [];
  try {
    await act(async () => root.render(themed(React.createElement(Editor, {
      name: 'Content', attribute: { type: 'richtext' }, onChange() {},
    }))));
    const select = rawProps.attributeControls.select;
    const render = (allowCustomValue) => act(async () => root.render(themed(React.createElement(select, {
      id: 'view', label: 'Вид', value: '', allowCustomValue,
      options: [{ value: '', label: 'Не выбрано' }, { value: '"dark"', label: 'Тёмный' }, { value: '"blue"', label: 'Синий' }],
      onChange: value => changes.push(value),
    }))));
    await render(false);
    const input = container.querySelector('input[role="combobox"]');
    assert.ok(input, 'search uses a text input');
    assert.equal(input.value, 'Не выбрано');
    await act(async () => input.click());
    assert.equal(input.value, '');
    assert.deepEqual([...document.querySelectorAll('[role="option"]')].map(option => option.textContent),
      ['Не выбрано', 'Тёмный', 'Синий']);
    assert.equal(document.querySelector('[role="option"][aria-selected="true"]')?.textContent, 'Не выбрано');
    const type = (value) => act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    const pressEnter = () => act(async () => input.dispatchEvent(new window.KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true,
    })));
    await type('Син');
    assert.ok([...document.querySelectorAll('[role="option"]')].some(option => option.textContent === 'Синий'));
    assert.ok(![...document.querySelectorAll('[role="option"]')].some(option => option.textContent === 'Тёмный'));
    await type('мой  стиль');
    await pressEnter();
    assert.deepEqual(changes, []);
    await render(true);
    await type('мой  стиль');
    await pressEnter();
    assert.deepEqual(changes, ['"мой  стиль"']);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
