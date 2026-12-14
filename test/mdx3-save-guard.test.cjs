const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire, Module } = require('node:module');

const packageDir = [path.resolve(__dirname, '..'), path.resolve(__dirname, '../packages/strapi-mdx-editor')].find(candidate => fs.existsSync(path.join(candidate, 'server/src/validation/mdx-compile-check.ts')));
assert.ok(packageDir, 'the actual Strapi MDX plugin source must exist');
const depsDir = process.env.BSM3214_PLUGIN_DEPS_DIR || packageDir;
const packageRequire = createRequire(path.join(depsDir, 'package.json'));
const ts = packageRequire('typescript');
const { errors } = packageRequire('@strapi/utils');
function loadActual(relative, bindings = {}) {
  const original = path.join(packageDir, 'server/src/validation', relative + '.ts');
  const virtual = path.join(depsDir, 'server/src/validation', path.dirname(relative), `__contract_${path.basename(relative)}.cjs`);
  const mod = new Module(virtual, module);
  mod.filename = virtual;
  mod.paths = Module._nodeModulePaths(path.dirname(virtual));
  const baseRequire = mod.require.bind(mod);
  mod.require = (id) => Object.prototype.hasOwnProperty.call(bindings, id) ? bindings[id] : baseRequire(id);
  mod._compile(ts.transpileModule(fs.readFileSync(original, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.Node16, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
  }).outputText, virtual);
  return mod.exports;
}
const checker = loadActual('mdx-compile-check');
const dbMapper = loadActual('db-error-mapper');
const constants = { getConfigValue: () => true, fragmentTypeId: 'plugin::mdx.fragment' };
const { createSaveGuardMiddleware } = loadActual('save-guard-middleware', {
  './mdx-compile-check': checker,
  './db-error-mapper': dbMapper,
  '../constants': constants,
  '../fragments/mdx-fields': loadActual('../fragments/mdx-fields'),
  '../fragments/expand': loadActual('../fragments/expand', { '../constants': constants }),
  './components-whitelist': { getKnownMdxComponents: async () => new Set() },
});
const component = 'sections.mdx';
const contentType = { attributes: { MainContent: { type: 'dynamiczone', components: [component] } } };
const componentSchema = { attributes: { Content: { type: 'richtext', customField: 'plugin::mdx.mdx' } } };
const makeData = (source) => ({ MainContent: [{ __component: component, Content: source }] });
function harness(action, source, existing) {
  let calls = 0;
  const strapi = {
    getModel: (uid) => uid === component ? componentSchema : undefined,
    documents: () => ({ findOne: async () => existing }),
    log: { warn() {} },
  };
  global.strapi = strapi;
  const data = makeData(source);
  const ctx = { action, uid: 'api::page.page', contentType, params: { documentId: 'doc', locale: 'ru', data } };
  const next = async () => { calls++; return 'saved'; };
  return { ctx, data, run: () => createSaveGuardMiddleware(strapi)(ctx, next), calls: () => calls };
}

test('create reports the original line for active unknown JSX after a multiline comment', async () => {
  const source = '{/* a\nb */}\n\n<Unknown />';
  const h = harness('create', source);
  const before = structuredClone(h.data);
  await assert.rejects(h.run(), (error) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.deepEqual(error.details.errors[0].path, ['MainContent', 0, 'Content']);
    assert.match(error.details.errors[0].message, /строка 4, столбец 1/);
    assert.match(error.details.errors[0].message, /Unknown/);
    return true;
  });
  assert.equal(h.calls(), 0);
  assert.deepEqual(h.data, before);
});

test('update permits unchanged invalid content already in the draft', async () => {
  const source = '{/* a\nb */}\n\n<Unknown />';
  const h = harness('update', source, makeData(source));
  assert.equal(await h.run(), 'saved');
  assert.equal(h.calls(), 1);
});

test('publish rejects malformed active JS in the existing draft', async () => {
  const h = harness('publish', '', makeData('{value +}'));
  await assert.rejects(h.run(), (error) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.deepEqual(error.details.errors[0].path, ['MainContent', 0, 'Content']);
    return true;
  });
  assert.equal(h.calls(), 0);
});
