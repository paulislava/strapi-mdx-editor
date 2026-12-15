const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire, Module } = require('node:module');

const packageDir = path.resolve(__dirname, '..');
const depsDir = process.env.MDX_PLUGIN_DEPS_DIR || packageDir;
const packageRequire = createRequire(path.join(depsDir, 'package.json'));
const ts = packageRequire('typescript');

function loadTypeScript(file, bindings = {}) {
  const original = path.join(packageDir, file);
  const virtual = path.join(depsDir, `__contract_${path.basename(file, '.ts')}.cjs`);
  const mod = new Module(virtual, module);
  mod.filename = virtual;
  mod.paths = Module._nodeModulePaths(path.dirname(virtual));
  const baseRequire = mod.require.bind(mod);
  mod.require = (id) =>
    Object.prototype.hasOwnProperty.call(bindings, id) ? bindings[id] : baseRequire(id);
  mod._compile(
    ts.transpileModule(fs.readFileSync(original, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.Node16,
        esModuleInterop: true,
        target: ts.ScriptTarget.ES2020,
      },
    }).outputText,
    virtual
  );
  return mod.exports;
}

const pluginConfig = loadTypeScript('server/src/config/index.ts', {
  '../../../shared/frontendPr': loadTypeScript('shared/frontendPr.ts'),
}).default;

function defaultConfig(environment, services) {
  return pluginConfig.default({
    env: (name) => ({ SERVICE_ENVIRONMENT: environment, MDX_SERVICES: services })[name],
  });
}

test('loads the optional services environment configuration without exposing malformed values', () => {
  const services = {
    portal: { storybookUrl: 'https://example.org/story', typesUrl: 'https://example.org/mdx-components.json' },
  };
  assert.deepEqual(defaultConfig('dev', JSON.stringify(services)).services, services);
  assert.throws(() => defaultConfig('dev', '{"authProxyToken":"private-fixture"'), {
    message: 'MDX_SERVICES must contain a JSON object.',
  });
});

for (const environment of [undefined, 'dev', 'pr']) {
  test(`component validation is disabled for ${environment ?? 'local'}`, () => {
    const config = defaultConfig(environment);

    assert.equal(config.validationEnabled, true);
    assert.equal(config.validateKnownComponents, false);
  });
}

for (const environment of ['ift', 'pre-prom', 'prom']) {
  test(`component validation is enabled for ${environment}`, () => {
    const config = defaultConfig(environment);

    assert.equal(config.validationEnabled, true);
    assert.equal(config.validateKnownComponents, true);
  });
}

const componentUid = 'sections.mdx';
const contentType = {
  attributes: {
    MainContent: { type: 'dynamiczone', components: [componentUid] },
  },
};
const componentSchema = {
  attributes: {
    Content: { type: 'richtext', customField: 'plugin::mdx.mdx' },
  },
};

let validateKnownComponents;
let whitelistRequests;
let receivedKnownComponents;
const knownComponents = new Set(['Known']);
const { createSaveGuardMiddleware } = loadTypeScript(
  'server/src/validation/save-guard-middleware.ts',
  {
    '../constants': {
      getConfigValue: (key) => (key === 'validateKnownComponents' ? validateKnownComponents : true),
    },
    '../fragments/mdx-fields': loadTypeScript('server/src/fragments/mdx-fields.ts'),
    '../fragments/expand': loadTypeScript('server/src/fragments/expand.ts', {
      '../constants': { fragmentTypeId: 'plugin::mdx.fragment' },
    }),
    './components-whitelist': {
      getKnownMdxComponents: async () => {
        whitelistRequests++;
        return knownComponents;
      },
    },
    './mdx-compile-check': {
      checkMdxCompiles: async (_source, components) => {
        receivedKnownComponents = components;
        return { ok: true, error: null };
      },
    },
    './db-error-mapper': { mapDatabaseError: (error) => error },
  }
);

async function runCreate(componentValidationEnabled) {
  validateKnownComponents = componentValidationEnabled;
  whitelistRequests = 0;
  receivedKnownComponents = undefined;
  let nextCalls = 0;
  const strapi = {
    getModel: (uid) => (uid === componentUid ? componentSchema : undefined),
    log: { warn() {} },
  };
  global.strapi = strapi;
  const ctx = {
    action: 'create',
    uid: 'api::page.page',
    contentType,
    params: {
      data: {
        MainContent: [{ __component: componentUid, Content: '<Unknown />' }],
      },
    },
  };

  await createSaveGuardMiddleware(strapi)(ctx, async () => {
    nextCalls++;
  });

  return { nextCalls };
}

test('disabled component validation still compiles MDX without requesting the manifest', async () => {
  const result = await runCreate(false);

  assert.equal(result.nextCalls, 1);
  assert.equal(whitelistRequests, 0);
  assert.equal(receivedKnownComponents, null);
});

test('enabled component validation compiles MDX with the frontend manifest', async () => {
  const result = await runCreate(true);

  assert.equal(result.nextCalls, 1);
  assert.equal(whitelistRequests, 1);
  assert.equal(receivedKnownComponents, knownComponents);
});
