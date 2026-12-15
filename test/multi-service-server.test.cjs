const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire, Module } = require('node:module');
const dir = path.resolve(__dirname, '..');
const deps = process.env.MDX_PLUGIN_DEPS_DIR || dir;
const ts = createRequire(path.join(deps, 'package.json'))('typescript');
function load(file, bindings = {}) {
  const mod = new Module(path.join(deps, '__multi.cjs'), module);
  mod.filename = path.join(deps, '__multi.cjs');
  mod.paths = Module._nodeModulePaths(deps);
  const requireBase = mod.require.bind(mod);
  mod.require = id => Object.hasOwn(bindings, id) ? bindings[id] : requireBase(id);
  mod._compile(ts.transpileModule(fs.readFileSync(path.join(dir, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.Node16, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText, mod.filename);
  return mod.exports;
}
const services = { alpha: { label: 'Alpha', storybookUrl: 'https://alpha.test/storybook', typesUrl: 'https://alpha.test/types' }, beta: { storybookUrl: 'https://beta.test/', typesUrl: 'https://beta.test/types' } };
let config = { services };
const constants = { getConfigValue: key => config[key] };
const shared = { '../../../shared/frontendPr': load('shared/frontendPr.ts') };
const manifest = load('server/src/validation/mdx-manifest.ts');
const controller = load('server/src/controllers/components.controller.ts', { ...shared, '../constants': constants, '../pluginId': { PLUGIN_ID: 'mdx' }, '../validation/mdx-manifest': manifest }).default();
const whitelist = load('server/src/validation/components-whitelist.ts', { '../constants': constants, './mdx-manifest': manifest });
const validator = load('server/src/config/index.ts', shared).default.validator;
const routes = load('server/src/routes/index.ts').default;
async function invoke(method, query = {}) {
  let value;
  await controller[method]({ query, set() {}, send: v => { value = v; }, badRequest: message => { value = { error: message }; } });
  return value;
}
test('services expose preview metadata through authenticated route only', async () => {
  config = { services };
  assert.deepEqual(await invoke('services'), [ { id: 'alpha', label: 'Alpha', storybookUrl: 'https://alpha.test/storybook' }, { id: 'beta', label: 'beta', storybookUrl: 'https://beta.test/' } ]);
  assert.ok(routes.find(r => r.path === '/services').config.policies.includes('admin::isAuthenticatedAdmin'));
  config = {};
  assert.deepEqual(await invoke('services'), []);
});
test('service selection fetches only configured manifest and rejects unknown ids', async () => {
  config = { services };
  const requests = [];
  global.fetch = async url => { requests.push(String(url)); return { ok: true, json: async () => ({ [new URL(url).hostname]: [] }) }; };
  assert.deepEqual(await invoke('index', { service: 'beta' }), { 'beta.test': [] });
  assert.deepEqual(await invoke('index'), { 'alpha.test': [], 'beta.test': [] });
  assert.ok((await invoke('index', { service: 'https://evil.test' })).error);
  assert.deepEqual(requests, ['https://beta.test/types', 'https://alpha.test/types', 'https://beta.test/types']);
});
test('save whitelist aggregates all services and fails open when any manifest is unavailable', async () => {
  config = { services };
  global.strapi = { log: { warn() {} } };
  global.fetch = async url => ({ ok: true, json: async () => ({ [new URL(url).hostname]: [] }) });
  whitelist.resetKnownMdxComponentsCache();
  assert.deepEqual(await whitelist.getKnownMdxComponents(), new Set(['alpha.test', 'beta.test']));
  global.fetch = async url => new URL(url).hostname === 'beta.test' ? { ok: false, status: 503 } : { ok: true, json: async () => ({ Alpha: [] }) };
  whitelist.resetKnownMdxComponentsCache();
  assert.equal(await whitelist.getKnownMdxComponents(), null);
});
test('service configuration requires HTTP(S) URLs without credentials', () => {
  validator({ services });
  for (const url of ['file:///tmp/types', 'https://user:secret@example.test/', 'not-a-url']) {
    assert.throws(() => validator({ services: { bad: { storybookUrl: 'https://example.test', typesUrl: url } } }));
    assert.throws(() => validator({ services: { bad: { storybookUrl: url, typesUrl: 'https://example.test' } } }));
  }
  assert.throws(() => validator({ services: { bad: { storybookUrl: 'https://example.test' } } }));
});
test('service credentials stay server-side and legacy configuration continues to work', async () => {
  config = { services: { alpha: { ...services.alpha, authHeader: 'Bearer secret', authProxyToken: 'proxy-secret' } } };
  let request;
  global.fetch = async (url, options) => { request = { url: String(url), options }; return { ok: true, json: async () => ({ Component: [] }) }; };
  assert.deepEqual(await invoke('services'), [{ id: 'alpha', label: 'Alpha', storybookUrl: 'https://alpha.test/storybook' }]);
  await invoke('index');
  assert.equal(new URL(request.url).searchParams.get('pr_auth_proxy_token'), 'proxy-secret');
  assert.equal(request.options.headers.Authorization, 'Bearer secret');
  config = { typesUrl: 'https://legacy.test/types' };
  assert.deepEqual(await invoke('index'), { Component: [] });
  assert.equal(new URL(request.url).hostname, 'legacy.test');
  assert.ok((await invoke('index', { service: 'alpha' })).error);
});
test('service ids and optional credential fields are validated', () => {
  assert.throws(() => validator({ services: { 'BAD/id': services.alpha } }));
  assert.throws(() => validator({ services: { alpha: { ...services.alpha, authHeader: 1 } } }));
});
test('default merge preserves each service authentication and skips failed manifests', async () => {
  config = { services: {
    alpha: { ...services.alpha, authHeader: 'Bearer alpha', authProxyToken: 'alpha-token' },
    beta: { ...services.beta, authHeader: 'Bearer beta', authProxyToken: 'beta-token' },
  } };
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: new URL(url), authorization: options.headers.Authorization });
    return requests.length === 1 ? { ok: true, json: async () => ({ Alpha: [] }) } : { ok: false, status: 503 };
  };
  assert.deepEqual(await invoke('index'), { Alpha: [] });
  assert.deepEqual(requests.map(({ url, authorization }) => [url.searchParams.get('pr_auth_proxy_token'), authorization]), [
    ['alpha-token', 'Bearer alpha'], ['beta-token', 'Bearer beta'],
  ]);
});
test('supplemental legacy manifests join only the default aggregate and save whitelist', async () => {
  config = { services, typesConfigs: [{ url: 'https://blog.test/types', authHeader: 'Bearer blog', authProxyToken: 'blog-token' }] };
  global.strapi = { log: { warn() {} } };
  const requests = [];
  let blogAvailable = true;
  global.fetch = async (url, options) => {
    const parsed = new URL(url);
    requests.push({ url: parsed, authorization: options.headers.Authorization });
    if (parsed.hostname === 'blog.test' && !blogAvailable) return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ [parsed.hostname]: [] }) };
  };
  assert.deepEqual(await invoke('index'), { 'alpha.test': [], 'beta.test': [], 'blog.test': [] });
  assert.equal(requests[2].url.searchParams.get('pr_auth_proxy_token'), 'blog-token');
  assert.equal(requests[2].authorization, 'Bearer blog');
  requests.length = 0;
  assert.deepEqual(await invoke('index', { service: 'alpha' }), { 'alpha.test': [] });
  assert.equal(requests.length, 1);
  whitelist.resetKnownMdxComponentsCache();
  assert.deepEqual(await whitelist.getKnownMdxComponents(), new Set(['alpha.test', 'beta.test', 'blog.test']));
  blogAvailable = false;
  whitelist.resetKnownMdxComponentsCache();
  assert.equal(await whitelist.getKnownMdxComponents(), null);
});
test('malformed manifests are unavailable to the editor and fail open on save', async () => {
  config = { services };
  global.strapi = { log: { warn() {} } };
  for (const malformed of [
    [], null, { Broken: {} }, { Broken: null }, { Broken: [null] },
    { Broken: [{ name: 'title', required: 'yes' }] },
    { Broken: [{ name: 'value', possibleValues: [0], valueDescriptions: [{ value: '0', description: 'Wrong type' }] }] },
  ]) {
    global.fetch = async url => ({ ok: true, json: async () => new URL(url).hostname === 'alpha.test' ? { Valid: [] } : malformed });
    assert.deepEqual(await invoke('index'), { Valid: [] });
    assert.equal(await invoke('index', { service: 'beta' }), null);
    whitelist.resetKnownMdxComponentsCache();
    assert.equal(await whitelist.getKnownMdxComponents(), null);
  }
});

test('mixed manifests keep component and prop documentation and merge both versions of props', async () => {
  config = { services };
  global.strapi = { log: { warn() {} } };
  const modern = {
    Card: {
      description: 'Карточка',
      attributes: [
        { name: 'title', type: 'string', description: 'Заголовок', required: true },
        { name: 'columns', type: 'enum', possibleValues: [0] },
      ],
    },
    Legacy: [{ name: 'first' }],
  };
  const legacy = {
    Card: [{ name: 'title', type: 'string' }, { name: 'columns', type: 'enum', possibleValues: [2] }, { name: 'theme' }],
    Legacy: [{ name: 'second' }],
  };
  global.fetch = async (url) => ({ ok: true, json: async () => new URL(url).hostname === 'alpha.test' ? modern : legacy });
  assert.deepEqual(await invoke('index', { service: 'alpha' }), modern);
  assert.deepEqual(await invoke('index'), {
    Card: {
      description: 'Карточка',
      attributes: [
        { name: 'title', type: 'string', description: 'Заголовок', required: true },
        { name: 'columns', type: 'enum', possibleValues: [0, 2] },
        { name: 'theme' },
      ],
    },
    Legacy: [{ name: 'first' }, { name: 'second' }],
  });
  whitelist.resetKnownMdxComponentsCache();
  assert.deepEqual(await whitelist.getKnownMdxComponents(), new Set(['Card', 'Legacy']));
});

test('legacy-shaped entries keep typed enum value descriptions from multiple services', async () => {
  config = { services };
  const alpha = { Card: [{ name: 'theme', possibleValues: ['', 0, '0'], valueDescriptions: [
    { value: '', description: 'Пустая тема' }, { value: 0, description: 'Числовая тема' },
  ] }] };
  const beta = { Card: [{ name: 'theme', possibleValues: ['0', false], valueDescriptions: [
    { value: '0', description: 'Строковая тема' }, { value: false, description: 'Без темы' },
  ] }] };
  global.fetch = async (url) => ({ ok: true, json: async () => new URL(url).hostname === 'alpha.test' ? alpha : beta });
  assert.deepEqual(await invoke('index', { service: 'alpha' }), alpha);
  assert.deepEqual(await invoke('index'), { Card: [{ name: 'theme', possibleValues: ['', 0, '0', false], valueDescriptions: [
    { value: '', description: 'Пустая тема' }, { value: 0, description: 'Числовая тема' },
    { value: '0', description: 'Строковая тема' }, { value: false, description: 'Без темы' },
  ] }] });
});
test('merged manifests keep required metadata without duplicating an undocumented prop', async () => {
  config = { services };
  global.fetch = async (url) => ({
    ok: true,
    json: async () => ({
      Card: new URL(url).hostname === 'alpha.test'
        ? [{ name: 'title', required: true, possibleTypes: ['string'] }]
        : [{ name: 'title', possibleTypes: ['number'] }],
    }),
  });
  assert.deepEqual(await invoke('index'), {
    Card: [{ name: 'title', required: true, possibleTypes: ['string', 'number'] }],
  });
});

test('configured defaults select independent preview and component manifests', async () => {
  config = { services, defaultStorybookService: 'beta', defaultTypesService: 'alpha' };
  global.fetch = async url => ({ ok: true, json: async () => ({ [new URL(url).hostname]: [] }) });
  assert.equal((await invoke('services')).find(service => service.defaultStorybook).id, 'beta');
  assert.deepEqual(await invoke('index'), { 'alpha.test': [] });
  assert.deepEqual(await invoke('index', { service: 'beta' }), { 'beta.test': [] });
  assert.throws(() => validator({ services, defaultTypesService: 'missing' }));
  assert.throws(() => validator({ services, defaultStorybookService: 'missing' }));
});

test('PR manifests and Storybook use the configured templates for the same service', async () => {
  config = { services: {
    ...services,
    alpha: {
      ...services.alpha,
      authHeader: 'Bearer main-only',
      pr: {
        typesUrl: 'https://pr-{pr}-alpha.dev.test/portal/mdx-components.json',
        storybookUrl: 'https://pr-{pr}-alpha-sb.dev.test/iframe.html?id=example',
        authProxyToken: 'pr-only',
      },
    },
  } };
  validator(config);
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: new URL(url), headers: options.headers });
    return { ok: true, json: async () => ({ NewCard: [] }) };
  };
  const alpha = (await invoke('services'))[0];
  assert.equal(alpha.prStorybookUrl, config.services.alpha.pr.storybookUrl);
  assert.equal(JSON.stringify(alpha).includes('pr-only'), false);
  assert.ok(routes.find(r => r.path === '/pr-components')?.config.policies.includes('admin::isAuthenticatedAdmin'));
  assert.deepEqual(await invoke('prComponents', { service: 'alpha', pr: '13534' }), { NewCard: [] });
  assert.equal(requests[0].url.href, 'https://pr-13534-alpha.dev.test/portal/mdx-components.json?pr_auth_proxy_token=pr-only');
  assert.equal(requests[0].headers.Authorization, undefined);
  for (const query of [
    { service: 'alpha', pr: '0' }, { service: 'alpha', pr: '1.example.com' },
    { service: 'alpha', pr: ['13534'] }, { service: 'beta', pr: '13534' },
  ]) assert.ok((await invoke('prComponents', query)).error);
  assert.ok((await invoke('index', { service: 'alpha', pr: '13534' })).error);
  assert.equal(requests.length, 1);

  for (const invalid of ['https://alpha.dev.test/{pr}', 'http://pr-{pr}-alpha.dev.test/types', 'https://pr-{pr}-alpha.dev.test@untrusted.test/types']) {
    assert.throws(() => validator({ services: { alpha: { ...config.services.alpha, pr: {
      ...config.services.alpha.pr, typesUrl: invalid,
    } } } }));
  }
});
