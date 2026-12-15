const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire, Module } = require('node:module');

const packageDir = path.resolve(__dirname, '..');
const depsDir = process.env.MDX_PLUGIN_DEPS_DIR || packageDir;
const packageRequire = createRequire(path.join(depsDir, 'package.json'));
const ts = packageRequire('typescript');
const { errors } = packageRequire('@strapi/utils');

function loadSource(relative, modules = new Map()) {
  if (modules.has(relative)) return modules.get(relative).exports;
  const filename = path.join(depsDir, relative + '.cjs');
  const instance = new Module(filename, module);
  instance.filename = filename;
  instance.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = instance.require.bind(instance);
  instance.require = (id) => id.startsWith('.')
    ? loadSource(path.normalize(path.join(path.dirname(relative), id)), modules)
    : originalRequire(id);
  modules.set(relative, instance);
  const source = fs.readFileSync(path.join(packageDir, relative + '.ts'), 'utf8');
  instance._compile(ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.Node16,
      esModuleInterop: true,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText, filename);
  return instance.exports;
}

const register = loadSource('server/src/register').default;
const fragmentController = loadSource('server/src/controllers/fragments.controller').default();
const mdx = { type: 'richtext', customField: 'plugin::mdx.mdx' };
const fragmentUid = 'plugin::mdx.fragment';
const articleUid = 'api::article.article';
const gridUid = 'sections.grid';
const cardUid = 'sections.card';
const fragmentType = { uid: fragmentUid, attributes: { Content: mdx } };
const article = {
  uid: articleUid,
  attributes: {
    Main: { type: 'dynamiczone', components: [gridUid, cardUid] },
    Content: mdx,
    Note: { type: 'text' },
    Related: { type: 'relation', target: articleUid },
  },
};
const grid = {
  uid: gridUid,
  modelType: 'component',
  globalId: 'ComponentSectionsGrid',
  attributes: { Cards: { type: 'component', component: cardUid, repeatable: true } },
};
const card = {
  uid: cardUid,
  modelType: 'component',
  globalId: 'ComponentSectionsCard',
  attributes: { Body: mdx },
};
const allModels = new Map([[articleUid, article], [fragmentUid, fragmentType], [gridUid, grid], [cardUid, card]]);
const marker = (id) => `{/* mdx-fragment:${id} */}`;

function fixture() {
  const middleware = [];
  const extensions = [];
  const versions = new Map();
  const fragments = new class extends Map {
    set(id, content) {
      versions.set(id, (versions.get(id) ?? 0) + 1);
      return super.set(id, content);
    }
  }();
  const requestedFragments = [];
  const content = {};
  const warnings = [];
  const documents = () => ({
    findOne: async () => content.draft,
    findMany: async () => content.drafts,
  });
  documents.use = (fn) => middleware.push(fn);
  const graphql = {
    config: (key) => key === 'endpoint' ? '/gql' : true,
    service: (name) => name === 'extension' ? { use: (fn) => extensions.push(fn) } : {
      naming: {
        getComponentName: (model) => model.globalId,
        getTypeName: (model) => model.uid === articleUid ? 'Article' : 'MdxFragment',
      },
    },
  };
  const app = {
    customFields: { register() {} },
    contentTypes: { [articleUid]: article, [fragmentUid]: fragmentType },
    components: { [gridUid]: grid, [cardUid]: card },
    getModel: (uid) => allModels.get(uid),
    requestContext: { get: () => content.request },
    documents,
    db: {
      inTransaction: () => content.transaction === true,
      transaction: async (callback) => {
        assert.equal(content.transaction, true);
        return callback({ onCommit: (notify) => (content.commit = notify) });
      },
      query: (uid) => ({
        findOne: async ({ where, select }) => {
          assert.equal(uid, fragmentUid);
          const { documentId } = where;
          if (select.includes('Content')) requestedFragments.push(documentId);
          if (!fragments.has(documentId)) return null;
          const fragment = { id: documentId, updatedAt: String(versions.get(documentId)), Content: fragments.get(documentId) };
          if (where.Content && fragment.Content !== where.Content.$eq) return null;
          const selected = Object.fromEntries(select.map((key) => [key, fragment[key]]));
          await content.beforeFragmentRead?.(documentId, select);
          return selected;
        },
      }),
    },
    plugin: (name) => name === 'graphql' ? graphql : {
      config: (key) => key !== 'validateKnownComponents',
      service: () => ({ findMany: async () => Array.from(fragments, ([documentId, Content]) => ({ documentId, Content })) }),
    },
    log: { warn: (message) => warnings.push(message) },
  };
  global.strapi = app;
  register({ strapi: app });

  return {
    app,
    content,
    fragments,
    requestedFragments,
    warnings,
    versions,
    async invoke(action, contentType, params, result) {
      let index = 0;
      const ctx = { action, contentType, uid: contentType.uid, params };
      const next = () => index < middleware.length ? middleware[index++](ctx, next) : Promise.resolve(result);
      return next();
    },
    graphqlResolver(key) {
      const configs = extensions.flatMap((extension) => Object.entries(extension().resolversConfig));
      const resolver = new Map(configs).get(key)?.middlewares[0];
      assert.equal(typeof resolver, 'function', `missing GraphQL middleware for ${key}`);
      return (value) => resolver(async () => value, {}, {}, { state: content.request?.state });
    },
  };
}

function request(type, path, method = 'GET') {
  return { request: { path, method }, state: { route: { info: { type } } }, set() {} };
}

test('REST expands nested references from fresh fragment values while administrative reads retain links', async () => {
  const h = fixture();
  h.fragments.set('outer', `## Раздел\n\n${marker('inner')}`);
  h.fragments.set('inner', 'Первая редакция');
  const original = {
    Content: marker('outer'),
    Note: marker('outer'),
    Main: [{ __component: gridUid, Cards: [{ Body: `Введение\n\n${marker('inner')}` }] }],
    Related: { Content: marker('inner') },
  };
  h.content.request = request('admin', '/content-manager/collection-types/api::article.article/doc');
  assert.deepEqual(await h.invoke('findOne', article, {}, original), original);
  assert.deepEqual(h.requestedFragments, []);

  h.content.request = request('content-api', '/api/articles/doc');
  const first = await h.invoke('findOne', article, {}, original);
  assert.deepEqual(first, {
    Content: '## Раздел\n\nПервая редакция',
    Note: original.Note,
    Main: [{ __component: gridUid, Cards: [{ Body: 'Введение\n\nПервая редакция' }] }],
    Related: { Content: 'Первая редакция' },
  });
  assert.deepEqual([...h.requestedFragments].sort(), ['inner', 'outer']);
  assert.equal(original.Content, marker('outer'));

  h.fragments.set('inner', 'Новая редакция');
  h.content.request = request('content-api', '/api/articles');
  const second = await h.invoke('findMany', article, {}, [original]);
  assert.equal(second[0].Content, '## Раздел\n\nНовая редакция');
  assert.deepEqual([...h.requestedFragments].sort(), ['inner', 'inner', 'outer']);
});

test('REST and GraphQL share raw fragments by ID and invalidate only the changed fragment', async () => {
  const h = fixture();
  h.fragments.set('outer', marker('inner'));
  h.fragments.set('inner', 'Старый');
  h.fragments.set('other', 'Независимый');
  const source = [marker('outer'), marker('other')].join('\n\n');
  h.content.request = request('content-api', '/api/articles/doc');
  assert.equal((await h.invoke('findOne', article, {}, { Content: source })).Content, 'Старый\n\nНезависимый');
  h.content.request = request('content-api', '/gql', 'POST');
  const resolve = h.graphqlResolver('Article.Content');
  assert.equal(await resolve(source), 'Старый\n\nНезависимый');
  assert.deepEqual(h.requestedFragments, ['outer', 'inner', 'other']);

  h.content.request = request('admin', '/content-manager');
  const previousVersion = h.versions.get('inner');
  h.fragments.set('inner', 'Новый');
  h.versions.set('inner', previousVersion);
  await h.invoke('update', fragmentType, { documentId: 'inner' }, { documentId: 'inner' });
  h.content.request = request('content-api', '/gql', 'POST');
  assert.equal(await resolve(source), 'Новый\n\nНезависимый');
  assert.deepEqual(h.requestedFragments, ['outer', 'inner', 'other', 'inner']);

  h.content.request = request('admin', '/content-manager');
  h.fragments.delete('inner');
  await h.invoke('delete', fragmentType, { documentId: 'inner' }, { documentId: 'inner' });
  h.content.request = request('content-api', '/gql', 'POST');
  assert.match(await resolve(source), /^\s*Независимый$/);
  assert.deepEqual(h.requestedFragments, ['outer', 'inner', 'other', 'inner', 'inner']);
});

test('a fragment edit invalidates a shared read that was still loading', async () => {
  const h = fixture();
  h.fragments.set('inner', 'Старый');
  let started;
  let resume;
  const loading = new Promise((resolve) => { started = resolve; });
  const waitForWrite = new Promise((resolve) => { resume = resolve; });
  h.content.beforeFragmentRead = async (id, select) => {
    if (id !== 'inner' || !select.includes('Content')) return;
    h.content.beforeFragmentRead = undefined;
    started();
    await waitForWrite;
  };
  h.content.request = request('content-api', '/gql', 'POST');
  const resolve = h.graphqlResolver('Article.Content');
  const first = resolve(marker('inner'));
  await loading;

  h.content.request = request('content-api', '/gql', 'POST');
  const second = resolve(marker('inner'));
  await Promise.resolve();
  assert.deepEqual(h.requestedFragments, ['inner']);

  h.content.request = request('admin', '/content-manager');
  h.fragments.set('inner', 'Новый');
  await h.invoke('update', fragmentType, { documentId: 'inner' }, { documentId: 'inner' });
  resume();
  assert.deepEqual(await Promise.all([first, second]), ['Новый', 'Новый']);
  assert.deepEqual(h.requestedFragments, ['inner', 'inner']);
});

test('a same-timestamp write from another process refreshes the cached fragment', async () => {
  const h = fixture();
  const resolve = h.graphqlResolver('Article.Content');
  h.content.request = request('content-api', '/gql', 'POST');
  h.fragments.set('known', 'Старый');
  assert.equal(await resolve(marker('known')), 'Старый');
  const previousVersion = h.versions.get('known');

  h.fragments.set('known', 'Новый');
  h.versions.set('known', previousVersion);
  h.content.request = request('content-api', '/gql', 'POST');
  assert.equal(await resolve(marker('known')), 'Новый');
  assert.deepEqual(h.requestedFragments, ['known', 'known']);
});

test('fragment content observed inside a rolled-back transaction never enters the shared cache', async () => {
  const h = fixture();
  h.fragments.set('inner', 'Сохранённый');
  const resolve = h.graphqlResolver('Article.Content');
  h.content.request = request('content-api', '/gql', 'POST');
  assert.equal(await resolve(marker('inner')), 'Сохранённый');

  const previousVersion = h.versions.get('inner');
  h.content.transaction = true;
  h.fragments.set('inner', 'Несохранённый');
  h.versions.set('inner', previousVersion);
  await h.invoke('update', fragmentType, { documentId: 'inner' }, { documentId: 'inner' });
  assert.equal(await resolve(marker('inner')), 'Несохранённый');
  assert.equal(typeof h.content.commit, 'function');

  h.fragments.set('inner', 'Сохранённый');
  h.versions.set('inner', previousVersion);
  h.content.transaction = false;
  h.content.request = request('content-api', '/gql', 'POST');
  assert.equal(await resolve(marker('inner')), 'Сохранённый');
  assert.deepEqual(h.requestedFragments, ['inner', 'inner']);
});

test('GraphQL expands root and component MDX scalars and keeps code, inline comments, and other field types', async () => {
  const h = fixture();
  h.content.request = request('content-api', '/gql', 'POST');
  h.fragments.set('known', 'Новый фрагмент');
  const protectedSource = `\`\`\`mdx\n${marker('absent')}\n\`\`\`\n\nВ строке ${marker('absent')}`;
  const root = h.graphqlResolver('Article.Content');
  const body = h.graphqlResolver('ComponentSectionsCard.Body');
  assert.equal(await root(protectedSource), protectedSource);
  assert.equal(h.content.request.state.mdxFragmentReferences, undefined);
  assert.equal(await body(`${protectedSource}\n\n${marker('known')}`), `${protectedSource}\n\nНовый фрагмент`);
  assert.equal(await root('До\r\r{  /*mdx-fragment:known*/  }\r\rПосле'), 'До\r\rНовый фрагмент\r\rПосле');
  assert.equal(h.content.request.state.mdxFragmentReferences, true);
  assert.deepEqual(h.requestedFragments, ['known']);
});

test('expanding a standalone marker preserves Markdown block boundaries and nested JSX indentation', async () => {
  const h = fixture();
  h.content.request = request('content-api', '/gql', 'POST');
  h.fragments.set('known', 'Один\n\nДва');
  const resolve = h.graphqlResolver('Article.Content');
  const result = await resolve(`<Grid>\n  До\n  ${marker('known')}\n  После\n</Grid>`);
  const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
  const children = parseVisualMdx(result).children[0].children;
  assert.deepEqual(children.map((node) => node.children[0].value), ['До', 'Один', 'Два', 'После']);
  assert.match(result, /\n  Один\n\n  Два\n/);
});

test('public reads omit missing or cyclic references and retain available MDX', async () => {
  const h = fixture();
  h.content.request = request('content-api', '/gql', 'POST');
  h.fragments.set('one', `Первый\n\n${marker('two')}`);
  h.fragments.set('two', `Второй\n\n${marker('one')}`);
  const result = await h.graphqlResolver('Article.Content')(`${marker('one')}\n\n${marker('missing')}\n\nКонец`);
  assert.match(result, /Первый[\s\S]*Второй[\s\S]*Конец/);
  assert.doesNotMatch(result, /mdx-fragment:/);
  assert.equal(h.content.request.state.mdxFragmentReferences, true);
  assert.equal(h.warnings.length, 2);
});

test('save validates the resolved MDX, rejects missing links, and keeps the stored source untouched', async () => {
  const h = fixture();
  const data = { Content: marker('linked') };
  const run = () => h.invoke('create', article, { data }, data);
  await assert.rejects(run, (error) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.deepEqual(error.details.errors[0].path, ['Content']);
    assert.match(error.message, /linked/);
    return true;
  });
  h.fragments.set('linked', '<Unclosed>');
  await assert.rejects(run, (error) => error instanceof errors.ValidationError && /Unclosed/.test(error.message));
  h.fragments.set('linked', 'Корректный фрагмент');
  assert.deepEqual(await run(), { Content: marker('linked') });
  assert.equal(data.Content, marker('linked'));
});

test('publish checks all draft locales and MDX in nested components', async () => {
  const h = fixture();
  h.content.drafts = [
    { Content: 'Готово' },
    { Main: [{ __component: gridUid, Cards: [{ Body: marker('missing') }] }] },
  ];
  await assert.rejects(h.invoke('publish', article, { documentId: 'a', locale: '*' }, 'published'), (error) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.deepEqual(error.details.errors[0].path, ['Main', 0, 'Cards', 0, 'Body']);
    return true;
  });
});

test('a direct publish validates omitted MDX on existing nested components at their incoming positions', async () => {
  const h = fixture();
  h.content.draft = {
    Main: [
      { id: 11, __component: gridUid, Cards: [{ id: 12, Body: 'Остальной текст' }, { id: 15, Body: marker('deleted') }] },
      { id: 11, __component: cardUid, Body: 'Другой тип компонента' },
    ],
  };
  const data = { Main: [{ id: '11', __component: gridUid, Cards: [{ id: '15' }, { id: 12 }] }] };
  const params = { documentId: 'article', status: 'published', data };
  const storedBefore = structuredClone(h.content.draft);
  const incomingBefore = structuredClone(data);

  await assert.rejects(h.invoke('update', article, params, 'published'), (error) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.deepEqual(error.details.errors[0].path, ['Main', 0, 'Cards', 0, 'Body']);
    assert.match(error.message, /deleted/);
    return true;
  });
  assert.deepEqual(h.content.draft, storedBefore);
  assert.deepEqual(data, incomingBefore);
});

test('a direct publish uses both dynamic-zone type and ID and respects explicit removals', async () => {
  const h = fixture();
  h.content.draft = {
    Main: [
      { id: 11, __component: gridUid, Cards: [{ id: 15, Body: marker('nested-missing') }] },
      { id: 11, __component: cardUid, Body: marker('zone-missing') },
    ],
  };
  const publish = (Main) => h.invoke('update', article, { documentId: 'article', status: 'published', data: { Main } }, 'published');
  await assert.rejects(publish([{ id: 11, __component: cardUid }]), /zone-missing/);
  assert.equal(await publish([{ id: 11, __component: cardUid, Body: null }]), 'published');
  assert.equal(await publish([{ id: 11, __component: gridUid, Cards: [] }]), 'published');
  assert.equal(await publish([{ id: 11, __component: gridUid, Cards: [{ Body: 'Новый компонент' }] }]), 'published');
  assert.equal(await publish([{ __component: cardUid, Body: 'Новый блок' }]), 'published');
});

test('changing a fragment rejects an indirect reference back to its own documentId', async () => {
  const h = fixture();
  h.fragments.set('this-one', 'Версия до изменения');
  h.fragments.set('another', marker('this-one'));
  await assert.rejects(h.invoke('update', fragmentType, { documentId: 'this-one', data: { Content: marker('another') } }, 'saved'), (error) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.match(error.message, /this-one/);
    return true;
  });
});

test('the editor catalogue keeps stable document IDs and returns an uncached response', async () => {
  const h = fixture();
  h.fragments.set('document-id', marker('another'));
  const headers = new Map();
  const ctx = { request: {}, set: (key, value) => headers.set(key, value), send: (body) => { ctx.body = body; } };
  await fragmentController.findMany(ctx);
  assert.deepEqual(ctx.body, [{ documentId: 'document-id', Content: marker('another') }]);
  assert.equal(headers.get('Cache-Control'), 'no-store');
});
