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

test('controller sends MDX beyond the previous character limit to the service', async () => {
    const source = '# Заголовок\n\n' + 'Текст без изменений.\n\n'.repeat(1500) + '<div>';
    const fixedSource = source + '</div>';
    const strapi = { plugin: () => ({ service: () => ({
        async fix(body) {
            assert.equal(body.source, source);
            return { fixedSource, changes: [] };
        },
    }) }) };
    const controller = loadSource('controllers/autofix.controller.ts', {
        '../pluginId': { PLUGIN_ID: 'mdx' },
    })({ strapi });
    let result;
    await controller.fix({
        request: { body: { source } },
        badRequest: (message) => assert.fail(message),
        send: (data) => { result = data; },
    });
    assert.deepEqual(result, { fixedSource, changes: [] });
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

test('provider errors redact credentials and MDX from the response and logs', () => withTestCredential(async () => {
    const logs = [];
    const providerError = new Error('test-credentials and test-MDX');
    providerError.response = { status: 503, config: { headers: { Authorization: 'test-credentials' } } };
    for (const failDuringCount of [true, false]) {
        const service = loadSource('services/autofix.service.ts', {
            '../validation/mdx-compile-check': {},
            gigachat: {
                __esModule: true,
                default: class {
                    async tokensCount() {
                        if (failDuringCount) throw providerError;
                        return { tokens: [{ tokens: 100 }, { tokens: 10 }] };
                    }

                    async chat() { throw providerError; }
                },
            },
        })({ strapi: { log: { error: (...args) => logs.push(args) } } });

        const result = await service.fix({ source: 'test-MDX' });
        assert.equal(result.status, 502);
        assert.doesNotMatch(JSON.stringify(result), /test-credentials|test-MDX/);
    }
    assert.deepEqual(logs, [['[mdx autofix] GigaChat HTTP 503'], ['[mdx autofix] GigaChat HTTP 503']]);
    assert.doesNotMatch(JSON.stringify(logs), /test-credentials|test-MDX/);
}));

function createModelFixture() {
    const compiler = new Module(resolve(__dirname, '../server/src/validation/mdx-compile-check.cjs'), module);
    compiler._compile(ts.transpileModule(
        readFileSync(resolve(__dirname, '../server/src/validation/mdx-compile-check.ts'), 'utf8'),
        { compilerOptions: { module: ts.ModuleKind.Node16 } },
    ).outputText, resolve(__dirname, '../server/src/validation/mdx-compile-check.cjs'));

    const model = { requests: [], counts: [], tokenCounts: [{ tokens: 250 }, { tokens: 1000 }] };
    const service = loadSource('services/autofix.service.ts', {
        '../validation/mdx-compile-check': compiler.exports,
        gigachat: {
            __esModule: true,
            default: class {
                constructor(options) { model.config = options; }
                async tokensCount(input, name) {
                    model.counts.push({ input, name });
                    if (model.countError) throw model.countError;
                    return { tokens: model.tokenCounts };
                }
                async chat(request) {
                    model.requests.push(request);
                    if (model.chatError) throw model.chatError;
                    return { choices: [model.choice] };
                }
            },
        },
    })({ strapi: { log: { error() {}, warn() {} } } });
    return { service, model };
}

function edit(originalText, fixedText, explanation = 'Исправлен JSX') {
    return { originalText, fixedText, explanation };
}

function patch(changes, finish_reason = 'stop') {
    return { finish_reason, message: { content: JSON.stringify({ changes }) } };
}

test('counts both full prompts and repairs a long MDX document with one generation', () => withTestCredential(async () => {
    const { service, model } = createModelFixture();
    const untouched = 'Длинный абзац без изменений.\n\n'.repeat(1500);
    const source = '# 🧪 Проверка\n\n<div>\n\n' + untouched + '<span}}>\n\nТекст\n\n</span}}>\n\n</div>';
    const opening = edit('<span}}>', '<span>');
    const closing = edit('</span}}>', '</span>');
    model.choice = patch([closing, opening]);

    const result = await service.fix({ source, errors: [{ message: 'Некорректный тег', line: 3006 }] });
    const openingOffset = source.indexOf(opening.originalText);
    const closingOffset = source.indexOf(closing.originalText);
    assert.ok(!result.error, result.error);
    assert.equal(result.fixedSource, source.replace('<span}}>', '<span>').replace('</span}}>', '</span>'));
    assert.deepEqual(result.changes, [
        { ...opening, from: openingOffset, to: openingOffset + opening.originalText.length },
        { ...closing, from: closingOffset, to: closingOffset + closing.originalText.length },
    ]);
    assert.equal(model.requests.length, 1);
    const [request] = model.requests;
    assert.deepEqual(request.messages.map(({ role }) => role), ['system', 'user']);
    assert.ok(request.messages[1].content.includes(source));
    assert.match(request.messages[1].content, /Некорректный тег \(строка 3006/);
    assert.deepEqual(model.counts, [{ input: request.messages.map(({ content }) => content), name: 'GigaChat-2-Pro' }]);
    assert.equal(request.max_tokens, 8192);
    assert.equal(model.config.model, 'GigaChat-2-Pro');
    assert.equal(model.config.timeout, 60);
    assert.equal(model.config.httpsAgent?.options.rejectUnauthorized, true);
}));

test('reserves response and message framing tokens and rejects over-budget or invalid counts before generation', () => withTestCredential(async () => {
    const { service, model } = createModelFixture();
    const source = '# Готовый MDX';
    model.choice = patch([]);

    model.tokenCounts = [{ tokens: 928 }, { tokens: 118624 }];
    assert.deepEqual(await service.fix({ source }), { fixedSource: source, changes: [] });
    for (const [tokenCounts, status] of [
        [[{ tokens: 928 }, { tokens: 118625 }], 413],
        [[{ tokens: 928 }], 502],
        [[{ tokens: 928 }, { tokens: -1 }], 502],
        [[{ tokens: 928 }, { tokens: '1200' }], 502],
    ]) {
        model.tokenCounts = tokenCounts;
        const result = await service.fix({ source });
        assert.equal(result.status, status);
        assert.equal(typeof result.error, 'string');
        assert.equal(model.requests.length, 1);
    }
}));

test('reports provider HTTP 413 as a context limit', (t) => withTestCredential(async () => {
    const source = '# Исходный текст';
    const overBudget = createModelFixture();
    overBudget.model.tokenCounts = [{ tokens: 100 }, { tokens: 128000 }];
    const expected = await overBudget.service.fix({ source });
    assert.equal(expected.status, 413);

    for (const [stage, generationCalls] of [['countError', 0], ['chatError', 1]]) {
        await t.test(stage, async () => {
            const { service, model } = createModelFixture();
            const error = new Error('provider error includes source or credentials');
            error.response = { status: 413, data: { source } };
            model[stage] = error;

            assert.deepEqual(await service.fix({ source }), expected);
            assert.equal(model.counts.length, 1);
            assert.equal(model.requests.length, generationCalls);
        });
    }
}));

test('only a complete response that yields a compilable whole document is accepted', () => withTestCredential(async () => {
    const { service, model } = createModelFixture();
    const source = '<div>\n\n<span}}>';
    const fixSpan = edit('<span}}>', '<span />');
    const fixDiv = edit('<div>', '<div />');

    model.choice = patch([fixSpan]);
    assert.match((await service.fix({ source })).error, /остались синтаксические ошибки/);

    model.choice = patch([fixSpan, fixDiv], 'length');
    assert.equal((await service.fix({ source })).status, 502);
    delete model.choice.finish_reason;
    assert.equal((await service.fix({ source })).status, 502);

    model.choice = patch([fixSpan, fixDiv]);
    model.choice.message.content = '\x60\x60\x60json\n' + model.choice.message.content + '\n\x60\x60\x60';
    assert.deepEqual(await service.fix({ source }), {
        fixedSource: '<div />\n\n<span />',
        changes: [{ ...fixDiv, from: 0, to: 5 }, { ...fixSpan, from: 7, to: source.length }],
    });
}));

test('rejects malformed, ambiguous and overlapping changes without returning a partial document', () => withTestCredential(async () => {
    const { service, model } = createModelFixture();
    const source = '# aa\n\n# aaa\n\n<div>';
    const fixDiv = edit('<div>', '<div />');
    for (const changes of [
        [fixDiv, edit('aa', 'bb')],
        [fixDiv, edit('# aaa', '# A'), edit('aaa', 'b')],
        [fixDiv, edit('нет в исходном тексте', 'новый текст')],
        [fixDiv, edit('', '<div />')],
        [fixDiv, { ...fixDiv, explanation: undefined }],
        [fixDiv, null],
        [fixDiv, edit('# aaa', '# aaa')],
    ]) {
        model.choice = patch(changes);
        const result = await service.fix({ source });
        assert.deepEqual(result, { status: 502, error: 'GigaChat вернул некорректный результат автоисправления.' });
    }

    model.choice = { finish_reason: 'stop', message: { content: JSON.stringify({ fixedSource: '# Подмена', changes: [] }) } };
    assert.equal((await service.fix({ source })).status, 502);

    model.choice = patch([fixDiv]);
    model.choice.message.content = model.choice.message.content.slice(0, -1);
    assert.equal((await service.fix({ source })).status, 502);
}));

test('uses the new default model API URL and honors GIGACHAT_BASE_URL', () => withTestCredential(async () => {
    const previous = process.env.GIGACHAT_BASE_URL;
    try {
        for (const baseUrl of [undefined, 'https://gigachat.example.test/api/v1']) {
            if (baseUrl === undefined) delete process.env.GIGACHAT_BASE_URL;
            else process.env.GIGACHAT_BASE_URL = baseUrl;
            const { service, model } = createModelFixture();
            model.choice = patch([]);
            await service.fix({ source: '# Готовый MDX' });
            assert.equal(model.config.baseUrl, baseUrl ?? 'https://api.giga.chat/v1');
        }
    } finally {
        if (previous === undefined) delete process.env.GIGACHAT_BASE_URL;
        else process.env.GIGACHAT_BASE_URL = previous;
    }
}));
