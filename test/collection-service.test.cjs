const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  module._compile(outputText, filename);
};

test('collection service reads nested MDX and stores view overrides without changing the schema', async () => {
  const uid = 'api::landing.landing';
  const mdx = { type: 'richtext', customField: 'plugin::mdx.mdx' };
  const schema = {
    kind: 'singleType',
    attributes: { sections: { type: 'dynamiczone', components: ['page.section'] } },
    pluginOptions: { mdx: { service: 'portal' } },
  };
  let value;
  global.strapi = {
    contentTypes: { [uid]: schema },
    components: {
      'page.section': { attributes: { nested: { type: 'component', component: 'page.copy' } } },
      'page.copy': { attributes: { text: mdx } },
    },
    store: () => ({ get: async () => value, set: async ({ value: next }) => { value = next; } }),
    plugin: () => ({ config: () => ({ portal: {}, help: {} }) }),
  };
  const controller = require('../server/src/controllers/index.ts').default.collectionService();
  const requests = [];
  const ctx = {
    params: { uid },
    state: { userAbility: { can(action) { requests.push(action); return action.includes('single-types'); } } },
    request: { body: {} },
    send(data) { this.body = data; },
    badRequest() { this.status = 400; },
    forbidden() { this.status = 403; },
    notFound() { this.status = 404; },
  };
  await controller.find(ctx);
  assert.deepEqual(ctx.body, { hasMdx: true, canConfigure: true, schemaService: 'portal' });
  ctx.request.body.service = 'help';
  await controller.update(ctx);
  await controller.find(ctx);
  assert.equal(ctx.body.viewService, 'help');
  assert.equal(schema.pluginOptions.mdx.service, 'portal');
  ctx.request.body.service = 'missing';
  await controller.update(ctx);
  assert.equal(ctx.status, 400);
  assert.equal(value.service, 'help');
  ctx.request.body.service = null;
  await controller.update(ctx);
  await controller.find(ctx);
  assert.equal(ctx.body.viewService, undefined);
  schema.kind = 'collectionType';
  ctx.request.body.service = '__all__';
  await controller.update(ctx);
  assert.equal(ctx.status, 403);
  ctx.state.userAbility.can = (action) => action.includes('collection-types');
  await controller.update(ctx);
  await controller.find(ctx);
  assert.equal(ctx.body.viewService, '__all__');
  assert.ok(requests.every((action) => action.endsWith('.configure-view')));
});
