const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { filterHooks } = require('../src/utils.ts');

const filename = path.resolve(__dirname, '../cloudflare/worker.ts');
const route = new Module(filename, module);
route.filename = filename;
route.paths = module.paths;
route.require = name => {
  if (name === '@cloudflare/containers') return { Container: class {}, ContainerProxy: class {} };
  if (name === './scrap') return {};
  if (name === 'aws4fetch') return { AwsClient: class { async sign(request) { return request; } } };
  return require(name);
};
route._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const worker = route.exports.default;
const request = (path, init) => new Request(`https://scaylit.example${path}`, init);

function mediaBucket(objects = new Map()) {
  let revision = 0;
  return {
    list: async ({ prefix }) => ({ objects: [...objects.values()].filter(item => item.key.startsWith(prefix)), truncated: false }),
    get: async (key) => objects.get(key) ?? null,
    head: async (key) => objects.get(key) ?? null,
    put: async (key, body, { customMetadata, onlyIf } = {}) => {
      const current = objects.get(key);
      if (onlyIf?.etagMatches && current?.etag !== onlyIf.etagMatches) return null;
      if (onlyIf?.etagDoesNotMatch === '*' && current) return null;
      const object = { key, uploaded: new Date(), customMetadata, etag: String(++revision), json: async () => JSON.parse(body) };
      objects.set(key, object);
      return object;
    },
    delete: async (key) => objects.delete(key),
  };
}

test('uploaded Influ photos are listed as images with their own preview, never as montage clips', async () => {
  const photo = { key: 'influs/reference.jpg', size: 123, uploaded: new Date('2026-09-08T12:00:00Z'), customMetadata: { tags: 'Alice' } };
  const env = { MEDIA: mediaBucket(new Map([[photo.key, photo]])) };
  const response = await worker.fetch(request('/api/list'), env);
  assert.equal(response.status, 200);
  const library = await response.json();
  assert.equal(library.influs.length, 1);
  assert.equal(library.influs[0].resource_type, 'image');
  assert.equal(library.influs[0].posterUrl, 'https://scaylit.example/media/influs/reference.jpg');
  assert.deepEqual(library.influs[0].tags, ['Alice']);
  assert.deepEqual(library.hooks, []);
  assert.deepEqual(library.captures, []);
});

test('photo upload signatures preserve the image MIME type, extension and tag', async () => {
  const env = { R2_ENDPOINT: 'https://r2.example', R2_BUCKET_NAME: 'test', MEDIA: { head: async () => null } };
  for (const [contentType, extension] of [['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/heic', 'heic']]) {
    const response = await worker.fetch(request('/api/sign-upload', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: 'influs', public_id: 'alice', contentType, tags: 'Portrait' }),
    }), env);
    assert.equal(response.status, 200);
    const upload = await response.json();
    assert.equal(upload.key, `influs/alice.${extension}`);
    assert.equal(upload.headers['Content-Type'], contentType);
    assert.equal(upload.headers['x-amz-meta-tags'], 'Portrait');
  }
});

test('an empty photo library stays compatible with the existing media collections', async () => {
  const response = await worker.fetch(request('/api/list'), { MEDIA: mediaBucket() });
  assert.deepEqual(await response.json(), { hooks: [], captures: [], musiques: [], influs: [], textes: [], hookCategories: [] });
});

test('classifies an already imported hook without modifying the video or its original tags', async () => {
  const hookId = 'hooks-face-reaction/already-imported.mp4';
  const influId = 'influs/alice.jpg';
  const uploaded = new Date('2026-09-08T12:00:00Z');
  const hook = { key: hookId, uploaded, size: 123, version: 'hook-1' };
  const influ = { key: influId, uploaded, size: 456, version: 'influ-1', customMetadata: { tags: 'Alice' } };
  const objects = new Map([[hookId, hook], [influId, influ]]);
  const env = { MEDIA: mediaBucket(objects) };
  const send = (path, method, body) => worker.fetch(request(path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  const list = async () => (await worker.fetch(request('/api/list'), env)).json();
  const classify = (classification) => send('/api/hook-classification', 'PUT', { hookId, classification });

  const name = 'Réactions / été';
  assert.equal((await send('/api/hook-categories', 'POST', { name: ` ${name} ` })).status, 200);
  assert.deepEqual((await list()).hookCategories, [name]);

  const association = { type: 'influ', value: influId };
  assert.equal((await classify(association)).status, 200);
  const [assigned] = (await list()).hooks;
  assert.deepEqual(assigned.hookClassification, association);
  assert.deepEqual(assigned.tags, ['face reaction']);
  assert.equal(assigned.lastModified, uploaded.toISOString());
  assert.equal(objects.get(hookId), hook);

  objects.set(influId, { ...influ, version: 'influ-2' });
  assert.equal((await list()).hooks[0].hookClassification, undefined);
  assert.equal((await classify({ type: 'influ', value: 'influs/missing.jpg' })).status, 404);

  const category = { type: 'category', value: name };
  assert.equal((await classify(category)).status, 200);
  assert.deepEqual((await list()).hooks[0].hookClassification, category);
  assert.equal((await classify(null)).status, 200);
  assert.equal((await list()).hooks[0].hookClassification, undefined);
});

test('renaming a legacy category keeps its hooks assigned and handles concurrent updates', async () => {
  const hookId = 'hooks/imported.mp4';
  const anotherHookId = 'hooks/another.mp4';
  const name = 'Réactions / été';
  const legacyCategory = `hook-categories/${encodeURIComponent(name)}`;
  const classificationKey = `hook-classifications/${hookId}`;
  const uploaded = new Date('2026-09-08T12:00:00Z');
  const classification = { key: classificationKey, customMetadata: { type: 'category', value: name, hookVersion: 'hook-1' } };
  const objects = new Map([
    [hookId, { key: hookId, uploaded, version: 'hook-1' }],
    [anotherHookId, { key: anotherHookId, uploaded, version: 'hook-2' }],
    [legacyCategory, { key: legacyCategory, customMetadata: { name } }],
    [classificationKey, classification],
  ]);
  const env = { MEDIA: mediaBucket(objects) };
  const send = (path, method, body) => worker.fetch(request(path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  const list = async () => (await worker.fetch(request('/api/list'), env)).json();
  const writeCategory = (method, body) => send('/api/hook-categories', method, body);

  assert.deepEqual((await list()).hooks.find(item => item.public_id === hookId).hookClassification, { type: 'category', value: name });
  const renamed = 'Été';
  const updates = await Promise.all([
    writeCategory('PUT', { previousName: name, name: ' E\u0301te\u0301 ' }),
    writeCategory('POST', { name: 'Autres' }),
  ]);
  assert.deepEqual(updates.map(response => response.status), [200, 200]);
  const afterRename = await list();
  assert.deepEqual(afterRename.hookCategories, [renamed, 'Autres']);
  assert.deepEqual(afterRename.hooks.find(item => item.public_id === hookId).hookClassification, { type: 'category', value: renamed });
  assert.equal(objects.get(classificationKey), classification);
  assert.equal((await writeCategory('PUT', { previousName: renamed, name: 'Autres' })).status, 409);
  assert.equal((await writeCategory('POST', { name })).status, 200);
  assert.equal((await send('/api/hook-classification', 'PUT', {
    hookId: anotherHookId, classification: { type: 'category', value: name },
  })).status, 200);
  const afterReuse = await list();
  assert.deepEqual(afterReuse.hooks.find(item => item.public_id === hookId).hookClassification, { type: 'category', value: renamed });
  assert.deepEqual(afterReuse.hooks.find(item => item.public_id === anotherHookId).hookClassification, { type: 'category', value: name });
});

test('the general hook list excludes hooks assigned to a category or influencer', () => {
  const uncategorized = { tags: ['ancien tag'] };
  const categorized = { tags: [], hookClassification: { type: 'category', value: 'Réactions' } };
  const associated = { tags: [], hookClassification: { type: 'influ', value: 'influs/alice.jpg' } };
  const hooks = [uncategorized, categorized, associated];
  const influencers = new Map([['influs/alice.jpg', 'Alice']]);

  assert.deepEqual(filterHooks(hooks, new Set(), influencers), [uncategorized]);
  assert.deepEqual(filterHooks(hooks, new Set(['Réactions', 'Alice']), influencers), [categorized, associated]);
  assert.deepEqual(filterHooks(hooks, new Set(['ancien tag']), influencers), [uncategorized]);
});
