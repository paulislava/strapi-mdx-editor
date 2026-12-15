const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const ts = require('typescript');
const React = require('react');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
global.window = dom.window; global.document = dom.window.document; global.navigator = dom.window.navigator;
global.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = require('react-dom/client');
const { act } = require('react-dom/test-utils');
const { EditorState } = require('@codemirror/state');
const { toggleBlockComment } = require('@codemirror/commands');
let codeMirrorProps;
let resolveFormat;
const noRenderErrors = [];
const originalLoad = Module._load;
const testRequire = Module.createRequire(path.resolve(__dirname, '../package.json'));
Module._load = function(request, parent, isMain) {
  if (request === './Editor.styled') return { __esModule: true, ...Object.fromEntries(['Container','Label','KeysText','KeysLabel','Buttons','ButtonsGroup','ActionButton','EditorContainer'].map(key => [key, 'div'])), BigActionButton: 'button', CodeMirror: React.forwardRef((props, ref) => { codeMirrorProps = props; return null; }) };
  if (request === '../../utils/format') return { __esModule: true, default: () => new Promise(resolve => { resolveFormat = resolve; }) };
  if (request === '../../utils/completions') return { __esModule: true, default: () => null };
  if (request === '../../utils/mdxLinter') return { __esModule: true, default: () => [], getMdxErrors: async () => [] };
  if (request === '../../hooks/useMdxRenderLinter') return { useMdxRenderLinter: () => ({ renderLinter: [], renderErrors: noRenderErrors }) };
  if (request.includes('FragmentsPopupButton')) return { FragmentsPopupButton: () => null };
  if (request.includes('PreviewPopupButton')) return { PreviewPopupButton: () => null };
  return originalLoad.apply(this, arguments);
};
for (const ext of ['.ts', '.tsx']) Module._extensions[ext] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.Node16, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText, filename);
const editorPackageDir = path.dirname(require.resolve('@paulislava/mdx-editor'));
const { Editor } = require(path.join(editorPackageDir, 'components/Editor/Editor.js'));
const { checkMdxCompiles } = require('../server/src/validation/mdx-compile-check.ts');
test('commenting a Grid compiles with MDX 3 and removes it from rendered JSX', async () => {
  const grid = '<Grid>\n  <Item />\n</Grid>';
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(React.createElement(Editor, { name: 'Content', value: grid, onChange() {} })));
  let state = EditorState.create({ doc: grid, selection: { anchor: 0, head: grid.length }, extensions: codeMirrorProps.extensions });
  const view = { get state() { return state; }, dispatch(transaction) { state = transaction.state; } };
  assert.equal(toggleBlockComment(view), true);
  const commented = state.doc.toString();
  const { evaluate } = await import(pathToFileURL(testRequire.resolve('mdx-preview-compiler')).href);
  const runtime = testRequire('react/jsx-runtime');
  const renderToStaticMarkup = testRequire('react-dom/server').renderToStaticMarkup;
  const preview = await evaluate(commented, runtime);
  assert.equal(renderToStaticMarkup(React.createElement(preview.default)), '');
  const result = await checkMdxCompiles(commented, new Set());
  assert.equal(result.ok, true, result.error?.message);
  assert.equal(toggleBlockComment(view), true);
  assert.equal(state.doc.toString(), grid);
  await act(async () => root.unmount());
});


test('validator still rejects invalid active MDX and unknown components', async () => {
  assert.equal((await checkMdxCompiles('<Grid><Item></Grid>', new Set(['Grid', 'Item']))).ok, false);
  assert.equal((await checkMdxCompiles('<Unknown />', new Set())).ok, false);
  assert.equal((await checkMdxCompiles('{/* <Unknown /> */}', new Set())).ok, true);
});

test('validator accepts mixed multiline commented and active components', async () => {
  const source = `{/* <!-- <Grid>\n<Hidden />\n</Grid> --> */}\n\n<Grid>Экскурсия<Button /></Grid>`;
  const result = await checkMdxCompiles(source, new Set(['Grid', 'Button']));
  assert.equal(result.ok, true, result.error?.message);
});

test('comments cannot bypass validation of active unknown or malformed MDX', async () => {
  for (const source of [
    '{/* <Unknown /> */}\n\n<Unknown />',
    '{/* <Unknown /> */}\n\n<Grid><Button></Grid>',
    '<Grid>{/* <Unknown /> */}<Unknown /></Grid>',
    '<Grid>{/* missing close */',
    '{/* c */}<Unknown />',
  ]) assert.equal((await checkMdxCompiles(source, new Set(['Grid', 'Button']))).ok, false, source);
});
