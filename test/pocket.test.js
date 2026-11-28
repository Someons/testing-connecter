import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHandler } from '../lib/pocket.js';
import { accountHandler } from '../lib/accounts.js';
import { sqliteStore } from '../lib/sqlite.js';

const setupKey = 'local-QA-setup-key-only-for-test-fixtures';
function fixture(t, handlerFactory = createHandler) {
  const directory = mkdtempSync(join(tmpdir(), 'pocketlink-test-'));
  const path = join(directory, 'pocketlink.sqlite');
  let store = sqliteStore(path);
  let now = 1_800_000_000_000;
  let handler = handlerFactory({ store, setupKey, secure: true, clock: () => now });
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });

  function client(view) {
    let cookie;
    return async function request(path, method = 'GET', data, options = {}) {
      const headers = { 'x-view': view, ...options.headers };
      if (options.guard !== false && method !== 'GET') headers['x-pocket'] = '1';
      if (cookie) headers.cookie = cookie;
      let body;
      if (data !== undefined) {
        if (Buffer.isBuffer(data)) body = data;
        else {
          headers['content-type'] = 'application/json';
          body = JSON.stringify(data);
        }
      }
      const url = new URL('https://pocketlink.test/api/pocket');
      url.searchParams.set('path', path);
      if (options.download) url.searchParams.set('download', '1');
      const response = await handler(new Request(url, { method, headers, body }));
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return response;
    };
  }

  return {
    client,
    advance: ms => { now += ms; },
    restart(newKey = setupKey) {
      store.close();
      store = sqliteStore(path);
      handler = handlerFactory({ store, setupKey: newKey, secure: true, clock: () => now });
    }
  };
}

const enroll = phone => phone('/api/setup', 'POST', { key: setupKey });
async function code(phone) {
  const response = await phone('/api/code', 'POST', {});
  assert.equal(response.status, 200);
  return (await response.json()).code;
}

test('two independent devices sync inbox items through persistent storage and revoke access', async t => {
  const instance = fixture(t);
  const phone = instance.client('phone');
  const desktop = instance.client('desktop');
  assert.deepEqual(await (await phone('/api/me')).json(), {
    role: null, enrolled: false, expires: null, secure: true, maxFile: 3 * 1024 ** 2, activeCodeExpires: null
  });
  assert.equal((await desktop('/api/items')).status, 401);
  assert.equal((await phone('/api/setup', 'POST', { key: 'wrong' })).status, 401);
  const pair = await enroll(phone);
  assert.equal(pair.status, 201);
  assert.match(pair.headers.get('set-cookie'), /__Host-pocket_phone=.*HttpOnly.*SameSite=Strict.*Secure/);
  assert.equal((await enroll(instance.client('phone'))).status, 409);
  const pin = await code(phone);
  assert.match(pin, /^\d{6}$/);
  const invalid = pin === '000000' ? '000001' : '000000';
  assert.equal((await desktop('/api/login', 'POST', { code: invalid })).status, 401);
  assert.equal((await desktop('/api/login', 'POST', { code: pin, label: 'QA Browser' })).status, 200);
  assert.equal((await instance.client('desktop')('/api/login', 'POST', { code: pin })).status, 401);

  const note = await phone('/api/text', 'POST', { title: 'Packing list', text: 'Laptop\nCharger' });
  assert.equal(note.status, 201);
  const { item } = await note.json();
  const link = await desktop('/api/text', 'POST', { text: 'https://example.org/pocketlink' });
  assert.equal((await link.json()).item.kind, 'link');
  assert.equal((await desktop('/api/items/' + item.id, 'DELETE')).status, 401);
  assert.equal((await phone('/api/text', 'POST', { text: 'blocked' }, { guard: false })).status, 403);
  assert.equal((await phone('/api/text', 'POST', { text: 'blocked' }, {
    headers: { origin: 'https://other.test' }
  })).status, 403);

  instance.restart();
  const items = await (await desktop('/api/items')).json();
  assert.deepEqual(items.items.map(i => i.name), ['example.org', 'Packing list']);
  const { sessions } = await (await phone('/api/sessions')).json();
  assert.equal(sessions[0].label, 'QA Browser');
  assert.equal(sessions[0].hash, undefined);
  assert.equal((await phone('/api/revoke', 'POST', { id: sessions[0].id })).status, 200);
  assert.equal((await desktop('/api/items')).status, 401);
  assert.equal((await phone('/api/items/' + item.id, 'DELETE')).status, 200);
});

test('binary files round-trip, support ranges, and are protected by session access', async t => {
  const instance = fixture(t);
  const phone = instance.client('phone');
  const desktop = instance.client('desktop');
  await enroll(phone);
  await desktop('/api/login', 'POST', { code: await code(phone) });
  const bytes = Buffer.from([0, 127, 240, 255]);
  const upload = await desktop('/api/upload', 'POST', bytes, {
    headers: { 'content-type': 'image/svg+xml', 'x-file-name': encodeURIComponent('QA # image.svg') }
  });
  assert.equal(upload.status, 201);
  const { item } = await upload.json();
  assert.equal(item.kind, 'file');
  const url = '/api/items/' + item.id + '/file';
  assert.equal((await instance.client('desktop')(url)).status, 401);
  const download = await phone(url, 'GET', undefined, { download: true });
  assert.match(download.headers.get('content-disposition'), /^attachment;.*QA%20%23%20image.svg$/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  const range = await desktop(url, 'GET', undefined, { headers: { range: 'bytes=1-2' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 1-2/4');
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), bytes.subarray(1, 3));
  assert.equal((await phone(url, 'GET', undefined, { headers: { range: 'bytes=15-' } })).status, 416);
  assert.equal((await phone('/api/upload', 'POST', Buffer.alloc(3 * 1024 ** 2 + 1))).status, 413);
  assert.equal((await phone('/api/items/' + item.id, 'DELETE')).status, 200);
  assert.equal((await desktop(url)).status, 404);
});

test('code redemption is atomic and access expires and resets', async t => {
  const instance = fixture(t);
  const phone = instance.client('phone');
  const first = instance.client('desktop');
  const second = instance.client('desktop');
  await enroll(phone);
  const expired = await code(phone);
  instance.advance(120_001);
  assert.equal((await first('/api/login', 'POST', { code: expired })).status, 401);
  const pin = await code(phone);
  const results = await Promise.all([first, second].map(browser => browser('/api/login', 'POST', { code: pin })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
  const active = results[0].ok ? first : second;
  instance.advance(900_001);
  assert.equal((await active('/api/items')).status, 401);
  await phone('/api/text', 'POST', { text: 'Retain after re-enrolling' });
  await first('/api/login', 'POST', { code: await code(phone) });
  const newKey = 'rotated-local-setup-key-for-the-test-only';
  instance.restart(newKey);
  assert.equal((await first('/api/items')).status, 401);
  assert.equal((await phone('/api/items')).status, 401);
  assert.equal((await phone('/api/setup', 'POST', { key: newKey })).status, 201);
  assert.equal((await (await phone('/api/items')).json()).items.length, 1);
  assert.equal((await phone('/api/unpair', 'POST', {})).status, 200);
  assert.equal((await phone('/api/items')).status, 401);
});

test('public signup, device sign-in, files, and one-time codes stay inside their account', async t => {
  const instance = fixture(t, accountHandler);
  const first = instance.client('phone');
  const second = instance.client('phone');
  const legacy = instance.client('phone');
  const browser = instance.client('desktop');
  const password = 'fixture-only-example-P9!';
  assert.equal((await enroll(legacy)).status, 201);
  await legacy('/api/text', 'POST', { text: 'Legacy private note' });
  assert.equal((await first('/api/signup', 'POST', { username: 'First-User', password })).status, 200);
  assert.equal((await second('/api/signup', 'POST', { username: 'second-user', password })).status, 200);
  assert.equal((await instance.client('phone')('/api/signup', 'POST', { username: 'first-user', password })).status, 409);
  assert.equal((await (await first('/api/me')).json()).username, 'first-user');
  assert.equal((await (await second('/api/items')).json()).items.length, 0);
  const note = (await (await first('/api/text', 'POST', { text: 'First inbox only' })).json()).item;
  const uploaded = (await (await first('/api/upload', 'POST', Buffer.from('private asset'), {
    headers: { 'x-file-name': 'private.txt', 'content-type': 'text/plain' }
  })).json()).item;
  const file = '/api/items/' + uploaded.id + '/file';
  assert.equal((await second(file)).status, 404);
  assert.equal((await second('/api/items/' + note.id, 'DELETE')).status, 404);
  assert.equal((await legacy(file)).status, 404);
  assert.equal((await (await legacy('/api/items')).json()).items[0].text, 'Legacy private note');
  const pin = await code(first);
  assert.equal((await browser('/api/login', 'POST', { username: 'second-user', code: pin })).status, 401);
  assert.equal((await browser('/api/login', 'POST', { code: pin })).status, 401);
  assert.equal((await browser('/api/login', 'POST', { username: 'first-user', code: pin })).status, 200);
  assert.equal(await (await browser(file)).text(), 'private asset');
  assert.equal((await browser('/api/items', 'GET', undefined, { headers: { 'x-account': 'second-user' } })).status, 401);
  assert.equal((await browser('/api/login', 'POST', { username: 'first-user', code: pin })).status, 401);
  instance.restart();
  const nextDevice = instance.client('phone');
  assert.equal((await nextDevice('/api/signin', 'POST', { username: 'first-user', password: 'incorrect-qa-password' })).status, 401);
  assert.equal((await nextDevice('/api/signin', 'POST', { username: 'first-user', password })).status, 200);
  assert.equal((await (await nextDevice('/api/items')).json()).items.length, 2);
  assert.equal((await first('/api/items')).status, 401);
  assert.equal((await browser('/api/items')).status, 401);
  assert.equal((await (await second('/api/items')).json()).items.length, 0);
});
