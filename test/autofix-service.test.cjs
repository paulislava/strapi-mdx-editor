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

test('both autofix endpoints require a Strapi admin session', () => {
    const routes = loadSource('routes/index.ts');
    for (const [method, path] of [['POST', '/autofix'], ['GET', '/autofix/:id']]) {
        const route = routes.find((route) => route.method === method && route.path === path);
        assert.ok(route, `${method} ${path}`);
        assert.notEqual(route.config.auth, false);
        assert.ok(route.config.policies.includes('admin::isAuthenticatedAdmin'));
    }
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
        state: { user: { id: 1 } },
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
        state: { user: { id: 1 } },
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

function createControllerFixture(fix) {
    const strapi = { plugin: () => ({ service: () => ({ fix }) }) };
    const controller = loadSource('controllers/autofix.controller.ts', {
        '../pluginId': { PLUGIN_ID: 'mdx' },
    })({ strapi });
    const context = (user) => ({
        state: { user },
        headers: {},
        set(name, value) { this.headers[name.toLowerCase()] = value; },
        send(data, status = 200) {
            this.status = status;
            this.body = data;
        },
        badRequest: (message) => assert.fail(message),
    });
    return {
        async start(id = 1, background = true) {
            const ctx = context({ id });
            ctx.request = { body: { source: '<p>', ...(background && { background: true }) } };
            await controller.fix(ctx);
            return ctx;
        },
        async read(id, owner = 1) {
            const ctx = context({ id: owner });
            ctx.params = { id };
            await controller.status(ctx);
            return ctx;
        },
    };
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test('background start returns before generation and only the owner can read the unchanged result', async () => {
    const model = {};
    model.response = new Promise((resolve) => { model.resolve = resolve; });
    const expected = { fixedSource: '<p />', changes: [] };
    const calls = [];
    const { start, read } = createControllerFixture((request) => {
        calls.push(request.source);
        return model.response;
    });

    let accepted;
    const post = start().then((res) => { accepted = res; });
    try {
        await nextTurn();
        assert.equal(accepted?.status, 202, 'the POST cannot wait for the provider response');
        const { id } = accepted.body;
        assert.equal(typeof id, 'string');
        assert.ok(id.length > 0);
        assert.equal(accepted.headers['cache-control'], 'no-store');

        const pending = await read(id);
        assert.equal(pending.status, 200);
        assert.deepEqual(pending.body, { status: 'pending' });
        assert.equal(pending.headers['cache-control'], 'no-store');
        assert.equal((await read(id, 2)).status, 404);
        assert.equal((await read('unknown')).status, 404);
        assert.equal((await read(id, null)).status, 401);
        assert.equal((await start(1)).status, 429);
        assert.equal((await start(null)).status, 401);

        model.resolve(expected);
        await nextTurn();
        assert.equal((await read(id, 2)).status, 404);
        for (let i = 0; i < 2; i += 1) {
            const complete = await read(id);
            assert.equal(complete.status, 200);
            assert.deepEqual(complete.body, expected);
        }
        assert.deepEqual(calls, ['<p>']);
    } finally {
        model.resolve(expected);
        await post;
    }
});

test('background provider failure retains the existing error status and message', async () => {
    const { start, read } = createControllerFixture(async () => ({ error: 'Недоступно', status: 502 }));
    const accepted = await start();
    assert.equal(accepted.status, 202);
    await nextTurn();

    const { status, body } = await read(accepted.body.id);
    assert.equal(status, 502);
    assert.deepEqual(body, { data: null, error: { status: 502, message: 'Недоступно' } });
});

test('autofix accepts admin IDs returned as decimal strings by PostgreSQL', async () => {
    const result = { fixedSource: '<p />', changes: [] };
    let complete;
    const { start, read } = createControllerFixture(() => new Promise((resolve) => { complete = resolve; }));
    try {
        const session = await start('42');
        assert.equal(session.status, 202);
        assert.equal((await start(42)).status, 429);
        assert.equal((await read(session.body.id, 42)).status, 200);
        assert.equal((await read(session.body.id, '43')).status, 404);
        for (const invalid of [null, '', '0', '042', ' 42', '4e1', 1.5]) {
            assert.equal((await read(session.body.id, invalid)).status, 401);
        }
    } finally {
        complete?.(result);
        await nextTurn();
    }

    const largeId = '9007199254740992';
    const job = await start(largeId);
    assert.equal(job.status, 202);
    try {
        assert.equal((await read(job.body.id, '9007199254740993')).status, 404);
        assert.deepEqual((await read(job.body.id, largeId)).body, { status: 'pending' });
    } finally {
        complete?.(result);
        await nextTurn();
    }
});

test('background jobs bound in-flight generations and expire results from polling', async () => {
    const systemNow = Date.now;
    let now = systemNow();
    const finishes = [];
    const result = { fixedSource: '<p />', changes: [] };
    const { start, read } = createControllerFixture(() => new Promise((resolve) => finishes.push(resolve)));
    Date.now = () => now;
    try {
        const results = await Promise.all(Array.from({ length: 4 }, (_, index) => start(index + 1)));
        assert.deepEqual(results.map(({ status }) => status), [202, 202, 202, 202]);
        assert.equal((await start(5)).status, 429);
        await nextTurn();
        assert.equal(finishes.length, 4);

        finishes[0](result);
        await nextTurn();
        now += 5 * 60_000 + 1;
        assert.equal((await read(results[0].body.id)).status, 404);
        assert.equal((await read(results[1].body.id, 2)).status, 200);

        now += 25 * 60_000;
        assert.deepEqual((await read(results[1].body.id, 2)).body, { status: 'pending' });

        now += 60_000;
        assert.equal((await read(results[1].body.id, 2)).status, 404);
        assert.equal((await start(2)).status, 429, 'an expired lookup cannot release a running generation slot');
        finishes[1](result);
        await nextTurn();
        assert.equal((await read(results[1].body.id, 2)).status, 404);
        assert.equal((await start(2)).status, 202);
    } finally {
        Date.now = systemNow;
        await nextTurn();
        finishes.forEach((finish) => finish(result));
    }
});

test('synchronous and background autofix share the owner and process-wide generation limits', async () => {
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const result = { fixedSource: '<p />', changes: [] };
    let calls = 0;
    const { start } = createControllerFixture(() => {
        calls += 1;
        return calls <= 4 ? pending : Promise.resolve(result);
    });

    assert.equal((await start(1)).status, 202);
    const syncRequests = [2, 3, 4].map((id) => start(id, false));
    try {
        await nextTurn();
        assert.equal(calls, 4);
        const rejected = await Promise.all([start(1, false), start(2), start(5, false), start(5)]);
        assert.deepEqual(rejected.map(({ status }) => status), [429, 429, 429, 429]);
        assert.equal(calls, 4);
    } finally {
        finish(result);
        await Promise.all(syncRequests);
    }

    assert.deepEqual((await Promise.all(syncRequests)).map(({ body }) => body), [result, result, result]);
    assert.equal((await start(2)).status, 202);
});

test('synchronous autofix releases the owner after an unexpected provider rejection', async () => {
    let calls = 0;
    const { start } = createControllerFixture(async () => {
        calls += 1;
        if (calls === 1) throw new Error('provider rejection');
        return { fixedSource: '<p />', changes: [] };
    });

    await assert.rejects(start(1, false), /provider rejection/);
    assert.equal((await start(1)).status, 202);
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
                        return { tokens: [{ tokens: 100 }, { tokens: 10 }, { tokens: 200 }] };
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

    const model = { requests: [], counts: [], tokenCounts: [{ tokens: 250 }, { tokens: 1000 }, { tokens: 200 }] };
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

test('asks GigaChat for structured edits and accepts only the expected function response', () => withTestCredential(async () => {
    const { service, model } = createModelFixture();
    const source = '<div>\n\nТекст.';
    const append = { location: 'end', originalText: '', fixedText: '\n\n</div>', explanation: 'Закрыт div' };
    const name = 'propose_mdx_changes';
    model.choice = {
        finish_reason: 'function_call',
        message: { function_call: { name, arguments: { changes: [append] } } },
    };
    assert.equal((await service.fix({ source })).fixedSource, source + append.fixedText);
    assert.deepEqual(model.requests[0].function_call, { name });
    assert.equal(model.requests[0].functions[0].name, name);
    assert.match(model.counts[0].input.at(-1), /propose_mdx_changes/);

    model.choice.message.function_call.arguments = JSON.stringify({ changes: [
        { location: 'fragment', ...edit('<div>', '<div />') },
    ] });
    assert.equal((await service.fix({ source })).fixedSource, '<div />\n\nТекст.');
    model.choice.message.function_call.name = 'different_function';
    assert.equal((await service.fix({ source })).status, 502);
}));

test('applies a single explicit insertion at the end of a long document with duplicate final lines', () => withTestCredential(async () => {
    const { service, model } = createModelFixture();
    const source = '# Проверка\n\n' + 'Абзац.\n\n'.repeat(3500) + '<div>\n\nАбзац.';
    const closing = { atEnd: true, fixedText: '\n\n</div>', explanation: 'Закрыт div' };
    model.choice = patch([closing]);

    const result = await service.fix({ source, errors: [{ message: 'Не закрыт div', line: 7003 }] });

    assert.deepEqual(result, {
        fixedSource: source + closing.fixedText,
        changes: [{ ...edit('', closing.fixedText, closing.explanation), from: source.length, to: source.length }],
    });
    assert.equal(model.requests.length, 1);

    model.choice = patch([closing, closing]);
    assert.equal((await service.fix({ source })).status, 502);
}));

test('autofix distinguishes OAuth connection errors from generation TLS errors', () => withTestCredential(async () => {
    const oauth = createModelFixture();
    oauth.model.countError = Object.assign(new Error('private provider details'), {
        code: 'ETIMEDOUT',
        config: { url: 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth', headers: { Authorization: 'private' } },
    });
    const oauthResult = await oauth.service.fix({ source: '<div>' });
    assert.equal(oauthResult.status, 502);
    assert.match(oauthResult.error, /(?:токен|OAuth).*истекло|истекло.*(?:токен|OAuth)/i);
    assert.match(oauthResult.error, /ETIMEDOUT/);
    assert.doesNotMatch(oauthResult.error, /ngw|private/);
    assert.equal(oauth.model.requests.length, 0);

    const generation = createModelFixture();
    generation.model.chatError = Object.assign(new Error('private provider details'), {
        code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    });
    const generationResult = await generation.service.fix({ source: '<div>' });
    assert.equal(generationResult.status, 502);
    assert.match(generationResult.error, /генерация правок/i);
    assert.match(generationResult.error, /сертификат/i);
    assert.doesNotMatch(generationResult.error, /private/);
}));

test('counts the full prompts and function schema and repairs a long MDX document with one generation', () => withTestCredential(async () => {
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
    const schema = JSON.stringify({ functions: request.functions, function_call: request.function_call });
    assert.deepEqual(model.counts, [{ input: [...request.messages.map(({ content }) => content), schema], name: 'GigaChat-2-Pro' }]);
    assert.equal(request.max_tokens, 8192);
    assert.equal(model.config.model, 'GigaChat-2-Pro');
    assert.equal(model.config.timeout, 300);
    assert.equal(model.config.httpsAgent?.options.rejectUnauthorized, true);
}));

test('caps the configured SDK request timeout at five minutes and uses that value as the default', () => withTestCredential(async () => {
    const key = 'GIGACHAT_MDX_AUTOFIX_TIMEOUT_SECONDS';
    const previous = process.env[key];
    try {
        for (const [value, expected] of [[undefined, 300], ['900', 300], ['120', 120], ['0', 300], ['invalid', 300]]) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
            const { service, model } = createModelFixture();
            model.choice = patch([]);
            await service.fix({ source: '# Готовый MDX' });
            assert.equal(model.config.timeout, expected, `configured seconds: ${value}`);
        }
    } finally {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
    }
}));

test('reserves response and message framing tokens and rejects over-budget or invalid counts before generation', () => withTestCredential(async () => {
    const { service, model } = createModelFixture();
    const source = '# Готовый MDX';
    model.choice = patch([]);

    model.tokenCounts = [{ tokens: 928 }, { tokens: 118424 }, { tokens: 200 }];
    assert.deepEqual(await service.fix({ source }), { fixedSource: source, changes: [] });
    for (const [tokenCounts, status] of [
        [[{ tokens: 928 }, { tokens: 118425 }, { tokens: 200 }], 413],
        [[{ tokens: 928 }, { tokens: 1200 }], 502],
        [[{ tokens: 928 }, { tokens: -1 }, { tokens: 200 }], 502],
        [[{ tokens: 928 }, { tokens: '1200' }, { tokens: 200 }], 502],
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
    overBudget.model.tokenCounts = [{ tokens: 100 }, { tokens: 128000 }, { tokens: 200 }];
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
