const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { Module } = require('node:module');
const { dirname, resolve } = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function loadSource(path, dependencies = {}) {
    const filename = resolve(__dirname, '../server/src', path);
    const mod = new Module(filename, module);
    mod.paths = Module._nodeModulePaths(dirname(filename));
    const requireDependency = mod.require.bind(mod);
    mod.require = (id) => Object.hasOwn(dependencies, id) ? dependencies[id] : requireDependency(id);
    mod._compile(ts.transpileModule(readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.Node16, esModuleInterop: true },
    }).outputText, filename);
    return mod.exports.default;
}

async function withTestCredential(run) {
    const previous = process.env.GIGACHAT_CREDENTIALS;
    process.env.GIGACHAT_CREDENTIALS = 'test-credentials';
    try {
        await run();
    } finally {
        if (previous === undefined) delete process.env.GIGACHAT_CREDENTIALS;
        else process.env.GIGACHAT_CREDENTIALS = previous;
    }
}

test('model endpoint requires a Strapi admin session', () => {
    const routes = loadSource('routes/index.ts');
    const route = routes.find(({ method, path }) => method === 'POST' && path === '/autofix');
    assert.ok(route);
    assert.notEqual(route.config.auth, false);
    assert.ok(route.config.policies.includes('admin::isAuthenticatedAdmin'));
});

test('invalid request is rejected before reaching the model', async () => {
    const fix = () => assert.fail('the request must not reach the model');
    const pluginId = { PLUGIN_ID: 'mdx' };
    const strapi = { plugin: () => ({ service: () => ({ fix }) }) };

    const controller = loadSource('controllers/autofix.controller.ts', { '../pluginId': pluginId })({ strapi });
    for (const body of [{ source: 123 }, { source: '<p>', errors: [null] }]) {
        const messages = [];
        const ctx = {
            request: { body },
            badRequest: (message) => messages.push(message),
            send: () => assert.fail('invalid requests must not succeed'),
        };
        await controller.fix(ctx);
        assert.equal(messages.length, 1);
    }
});

test('controller reports model failure without sending a successful response', async () => {
    const strapi = { plugin: () => ({ service: () => ({ fix: async () => ({ error: 'Недоступно', status: 502 }) }) }) };
    const controller = loadSource('controllers/autofix.controller.ts', {
        '../pluginId': { PLUGIN_ID: 'mdx' },
    })({ strapi });
    const ctx = {
        request: { body: { source: '<p>' } },
        throw: () => assert.fail('Strapi replaces thrown 502 messages with Bad Gateway'),
        send(data, status) {
            this.status = status;
            this.body = data;
        },
    };
    await controller.fix(ctx);
    assert.equal(ctx.status, 502);
    assert.deepEqual(ctx.body, { data: null, error: { status: 502, message: 'Недоступно' } });
});

test('model errors redact credentials and MDX from the response and logs', () => withTestCredential(async () => {
    const logs = [];
    const providerError = new Error('test-credentials and test-MDX');
    providerError.response = { status: 503, config: { headers: { Authorization: 'test-credentials' } } };
    const service = loadSource('services/autofix.service.ts', {
        '../validation/mdx-compile-check': {},
        gigachat: { default: class { async chat() { throw providerError; } }, __esModule: true },
    })({ strapi: { log: { error: (...args) => logs.push(args) } } });

    const result = await service.fix({ source: 'test-MDX' });
    assert.ok(result.error);
    assert.doesNotMatch(JSON.stringify(result), /test-credentials|test-MDX/);
    assert.ok(logs.length > 0);
    assert.doesNotMatch(JSON.stringify(logs), /test-credentials|test-MDX/);
}));

test('only a complete, compilable model response is accepted', () => withTestCredential(async () => {
    const compiler = new Module(resolve(__dirname, '../server/src/validation/mdx-compile-check.cjs'), module);
    compiler._compile(ts.transpileModule(
        readFileSync(resolve(__dirname, '../server/src/validation/mdx-compile-check.ts'), 'utf8'),
        { compilerOptions: { module: ts.ModuleKind.Node16 } },
    ).outputText, resolve(__dirname, '../server/src/validation/mdx-compile-check.cjs'));

    let config;
    let choice;
    const service = loadSource('services/autofix.service.ts', {
        '../validation/mdx-compile-check': compiler.exports,
        gigachat: {
            __esModule: true,
            default: class {
                constructor(options) { config = options; }
                async chat() { return { choices: [choice] }; }
            },
        },
    })({ strapi: { log: { error() {}, warn() {} } } });

    const source = '<div>';
    for (const [fixedSource, finish_reason] of [['<div>', 'stop'], ['<div />', 'length'], ['', 'stop']]) {
        choice = { finish_reason, message: { content: JSON.stringify({ fixedSource, changes: [] }) } };
        assert.ok((await service.fix({ source })).error);
    }

    choice = { finish_reason: 'stop', message: { content: '\x60\x60\x60json\n{"fixedSource":"<div />","changes":[]}\n\x60\x60\x60' } };
    assert.deepEqual(await service.fix({ source }), { fixedSource: '<div />', changes: [] });
    assert.equal(config.timeout, 60);
    assert.equal(config.httpsAgent?.options.rejectUnauthorized, true);
}));
