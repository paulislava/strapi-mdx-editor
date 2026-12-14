const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire, Module } = require('node:module');

// This file also works after moving it to packages/strapi-mdx-editor/test/.
// No compiler mocks: execute the actual checker with its real installed dependencies.
// BSM3214_PLUGIN_DEPS_DIR is optional and only selects an existing dependency tree.
const packageDir = [
  path.resolve(__dirname, '..'),
  path.resolve(__dirname, '../packages/strapi-mdx-editor'),
].find((candidate) => fs.existsSync(path.join(candidate, 'server/src/validation/mdx-compile-check.ts')));
assert.ok(packageDir, 'the actual Strapi MDX plugin source must exist');
const dependencyDir = process.env.BSM3214_PLUGIN_DEPS_DIR || packageDir;
const packageRequire = createRequire(path.join(dependencyDir, 'package.json'));
const ts = packageRequire('typescript');
const sourceFile = path.join(packageDir, 'server/src/validation/mdx-compile-check.ts');
const source = fs.readFileSync(sourceFile, 'utf8');
// An in-memory filename beside the dependency tree also preserves native import()
// resolution in Node 18. The checker source and the dependency tree are not changed.
const virtualFile = path.join(dependencyDir, 'server/src/validation/__mdx3-contract-check.cjs');
const checker = new Module(virtualFile, module);
checker.filename = virtualFile;
checker.paths = Module._nodeModulePaths(path.dirname(virtualFile));
checker._compile(
  ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.Node16,
      esModuleInterop: true,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText,
  virtualFile,
);
const { checkMdxCompiles } = checker.exports;
console.log(`Checker: ${sourceFile}; Node: ${process.version}; dependencies: ${dependencyDir}`);

test('active bare JavaScript syntax errors are rejected even without a component manifest', async () => {
  const results = await Promise.all([
    checkMdxCompiles('{value +}', new Set()),
    checkMdxCompiles('{value +}', null),
  ]);
  assert.deepEqual(results.map((result) => result.ok), [false, false]);
  for (const result of results) {
    assert.match(result.error?.message || '', /parse|acorn|Unexpected|expression|syntax/i);
  }
});

test('unknown component diagnostics retain original coordinates after a multiline comment', async () => {
  const source = '{/* first\nsecond\nthird */}\n\n<Unknown />';
  const result = await checkMdxCompiles(source, new Set());
  assert.equal(result.ok, false);
  assert.match(result.error?.message || '', /Unknown/);
  assert.deepEqual(
    { line: result.error?.line, column: result.error?.column },
    { line: 5, column: 1 },
  );
});

test('exported local components are available without an external component registration', async () => {
  const result = await checkMdxCompiles(
    'export const Local = () => <div>local</div>\n\n<Local />',
    new Set(),
  );
  assert.equal(result.ok, true, result.error?.message);
  assert.equal(result.error, null);
});

test('active unknown components in expressions are rejected while manifest absence is fail-open', async () => {
  const source = '{true && <Unknown />}';
  const rejected = await checkMdxCompiles(source, new Set());
  assert.equal(rejected.ok, false);
  assert.match(rejected.error?.message || '', /Unknown/);
  const accepted = await checkMdxCompiles(source, null);
  assert.equal(accepted.ok, true, accepted.error?.message);
});

test('native comments hide inactive unknown components without hiding active JSX errors', async () => {
  assert.equal((await checkMdxCompiles('{/* <Unknown /> */}', new Set())).ok, true);
  const broken = await checkMdxCompiles('{/* hidden */}\n\n<Grid><Item></Grid>', new Set(['Grid', 'Item']));
  assert.equal(broken.ok, false);
  assert.match(broken.error?.message || '', /closing|Expected|Unexpected/i);
});

test('raw heading ID annotations stay accepted', async () => {
  const result = await checkMdxCompiles('# Heading {#anchor}', new Set());
  assert.equal(result.ok, true, result.error?.message);
});

test('validation compiles source without evaluating module-level JavaScript', async () => {
  const key = '__bsm3214ValidatorExecuted';
  globalThis[key] = 0;
  try {
    const source = 'export const value = (() => { globalThis.__bsm3214ValidatorExecuted += 1; throw new Error("must not execute"); })()\n\n<div>{value}</div>';
    const result = await checkMdxCompiles(source, new Set());
    assert.equal(result.ok, true, result.error?.message);
    assert.equal(globalThis[key], 0);
  } finally { delete globalThis[key]; }
});
