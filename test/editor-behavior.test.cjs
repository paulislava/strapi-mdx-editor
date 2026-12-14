const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
global.window = dom.window; global.document = dom.window.document; global.navigator = dom.window.navigator; global.MutationObserver = dom.window.MutationObserver;
global.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = require('react-dom/client');
const { act } = require('react-dom/test-utils');
const { ThemeProvider } = require('styled-components');
const { lightTheme } = require('@strapi/design-system');
const themed = child => React.createElement(ThemeProvider, { theme: lightTheme }, child);
const originalLoad = Module._load;
let rawProps;
let renderRawError = () => null;
const requests = [];
const post = async (path, body) => {
  requests.push({ path, body });
  return { data: { fixedSource: '<div />', changes: [] } };
};
Module._load = function(request, parent, isMain) {
  if (request === '@paulislava/mdx-editor') return { Editor: props => {
    rawProps = props;
    return React.createElement('div', null,
      React.createElement('label', { htmlFor: props.name }, props.label),
      renderRawError(props),
      React.createElement('div', { className: 'cm-content', contentEditable: true, suppressContentEditableWarning: true }, props.value),
    );
  } };
  if (request === '@strapi/strapi/admin') return { useFetchClient: () => ({ post }) };
  if (request === '../ErrorBoundary') return { ErrorBoundary: ({ children }) => children };
  return originalLoad.apply(this, arguments);
};
for (const ext of ['.ts', '.tsx']) Module._extensions[ext] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText, filename);
};
global.fetch = async () => ({ ok: true, json: async () => [] });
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
    { path: '/mdx/autofix', body: { source: '<div>', errors: [error] } },
    { path: '/mdx/autofix', body: { source: '<div>', singleError: error } },
  ]);
  await act(async () => root.unmount());
});


test('autofix failure shows a dismissible alert in both Strapi themes', async () => {
  const { darkTheme } = require('@strapi/design-system');
  for (const theme of [lightTheme, darkTheme]) {
    const source = '<div>';
    const message = 'Некорректный ответ автоисправления';
    let dismissed = false;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const editor = React.createElement(ThemeProvider, { theme }, React.createElement(Editor, {
      name: 'Content', label: 'MDX', attribute: { type: 'richtext' }, value: source,
      onChange() { assert.fail('Показ ошибки не должен менять MDX'); },
    }));
    renderRawError = props => !dismissed && props.renderAutoFixError?.(message, () => { dismissed = true; });
    try {
      await act(async () => root.render(editor));
      const alert = container.querySelector('[role="alert"]');
      assert.ok(alert, 'Ошибка должна быть доступна как алерт');
      assert.match(alert.textContent, /Не удалось автоисправить MDX/);
      assert.match(alert.textContent, new RegExp(message));
      const close = alert.parentElement.querySelector('button');
      assert.ok(close, 'Алерт должен закрываться');
      assert.match(close.textContent, /Закрыть ошибку/);
      await act(async () => close.click());
      assert.ok(dismissed);
      assert.equal(container.querySelector('.cm-content').textContent, source);
    } finally {
      renderRawError = () => null;
      await act(async () => root.unmount());
      container.remove();
    }
  }
});

test('autofix failure falls back to the browser alert when Strapi Alert is absent', async () => {
  const editorModule = require.resolve('../admin/src/components/Editor/Editor.tsx');
  const load = Module._load;
  const browserAlert = window.alert;
  const messages = [];
  const container = document.createElement('div');
  const root = createRoot(container);
  let EditorWithoutAlert;
  try {
    Module._load = function(name, ...args) {
      const result = load.call(this, name, ...args);
      return name === '@strapi/design-system' ? { ...result, Alert: undefined } : result;
    };
    delete require.cache[editorModule];
    EditorWithoutAlert = require(editorModule).default;
  } finally {
    Module._load = load;
  }
  try {
    window.alert = (message) => messages.push(message);
    const failure = new Error('Сервис недоступен');
    renderRawError = (props) => props.renderAutoFixError?.(failure.message, () => {});
    await act(async () => root.render(themed(React.createElement(EditorWithoutAlert, {
      name: 'Content', label: 'MDX', attribute: { type: 'richtext' }, value: '<div>',
      onChange() { assert.fail('Показ ошибки не должен менять MDX'); },
    }))));

    await act(async () => rawProps.onAutoFixError?.(failure));
    assert.deepEqual(messages, [failure.message]);
    assert.equal(container.querySelector('[role="alert"]'), null);
    assert.equal(container.querySelector('.cm-content').textContent, '<div>');
  } finally {
    window.alert = browserAlert;
    renderRawError = () => null;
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
