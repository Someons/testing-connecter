import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createHandler, readJson, json, error, protectWrite, cookieNames } from './pocket.js';

const derive = promisify(scrypt);
const usernamePattern = /^[a-z0-9][a-z0-9_-]{2,23}$/;
const MAX_ACCOUNTS = 32;
const STORAGE_PER_ACCOUNT = 4 * 1024 ** 2;
const canonicalName = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const hashKey = value => createHash('sha256').update(value).digest('hex');
const fallbackSalt = randomBytes(16).toString('hex');
const fallbackHash = randomBytes(32);

async function passwordHash(password, salt) {
  return derive(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 ** 2 });
}

export function accountHandler({ store, setupKey, secure, clientAddress, clock = Date.now }) {
  const { phone: phoneCookie, browser: browserCookie } = cookieNames(secure);
  const legacy = createHandler({ store, setupKey, secure, clock });

  function scoped(username) {
    return createHandler({ store: store.scope(username), managedAccount: username, secure, clock,
      maxStorage: STORAGE_PER_ACCOUNT });
  }

  function accountCookie(value) {
    const [name, token, extra] = (value ?? '').split('.');
    return !extra && token && usernamePattern.test(name) ? { name, token } : null;
  }

  function routeRequest(request, username, payload, view) {
    const headers = new Headers(request.headers);
    if (view) headers.set('x-view', view);
    const cookies = (headers.get('cookie') ?? '').split(/;\s*/).flatMap(pair => {
      const [name, value] = pair.split('=', 2);
      if (![phoneCookie, browserCookie].includes(name)) return [];
      const parsed = accountCookie(value);
      if (username && parsed?.name === username) return name + '=' + parsed.token;
      if (!username && !parsed && value) return pair;
      return [];
    });
    headers.set('cookie', cookies.join('; '));
    if (payload === undefined) return new Request(request, { headers });
    headers.set('content-type', 'application/json');
    headers.delete('content-length');
    return new Request(request.url, { method: request.method, headers, body: JSON.stringify(payload) });
  }

  async function forward(request, username, { payload, view, issuePhone = false } = {}) {
    const inner = routeRequest(request, username, payload, view);
    const response = await (username ? scoped(username) : legacy)(inner, { issuePhone });
    if (!username) return response;
    const cookie = response.headers.get('set-cookie');
    if (cookie) response.headers.set('set-cookie', cookie.replace(/^([^=]+=)([^;]+)/,
      (_, name, token) => name + username + '.' + token));
    return response;
  }

  async function limit(key, seconds, allowed) {
    if (await store.countAttempt(key, seconds) > allowed) {
      throw error('Too many attempts. Try again later.', 429);
    }
  }

  return async request => {
    try {
      if (!store) throw error('PocketLink is waiting for storage to be configured.', 503);
      const url = new URL(request.url);
      const path = url.searchParams.get('path');
      if (request.method !== 'GET') protectWrite(request);
      const requestedView = request.headers.get('x-view') === 'phone' ? 'phone' : 'desktop';

      if (request.method === 'POST' && ['/api/signup', '/api/signin', '/api/login'].includes(path)) {
        const input = await readJson(request);
        const username = canonicalName(input.username);
        const ip = hashKey(clientAddress?.(request) || 'local');
        if (path === '/api/login') {
          await limit('code:' + ip, 300, 30);
          if (username && !usernamePattern.test(username)) throw error('Enter a valid username.', 400);
          return forward(request, username, { payload: input });
        }
        if (requestedView !== 'phone') throw error('Open the account page to continue.', 403);
        if (!usernamePattern.test(username)) {
          throw error('Choose 3–24 letters, numbers, underscores or hyphens, starting with a letter or number.', 400);
        }
        const password = input.password;
        if (typeof password !== 'string' || password.length > 128 || password.length < 12) {
          throw error('Enter a password between 12 and 128 characters.', 400);
        }
        const creating = path === '/api/signup';
        await limit((creating ? 'signup:' : 'signin:') + ip, creating ? 3600 : 900, creating ? 4 : 20);
        if (!creating) await limit('user:' + username, 900, 12);
        const record = creating ? null : await store.account(username);
        const salt = creating ? randomBytes(16).toString('hex') : record?.salt ?? fallbackSalt;
        const derived = await passwordHash(password, salt);
        if (creating) {
          const result = await store.registerAccount(username, { salt, hash: derived.toString('hex') }, MAX_ACCOUNTS);
          if (result === 'taken') throw error('That username is already taken.', 409);
          if (result !== 'created') throw error('New account capacity has been reached.', 503);
        } else if (!timingSafeEqual(derived, record ? Buffer.from(record.hash, 'hex') : fallbackHash) || !record) {
          throw error('Username or password is incorrect.', 401);
        }
        return forward(request, username, { payload: {}, issuePhone: true });
      }

      const cookies = new Map((request.headers.get('cookie') ?? '').split(/;\s*/).map(part => part.split('=', 2)));
      const file = request.method === 'GET' && path?.endsWith('/file');
      const view = file && (url.searchParams.get('view') === 'phone' ||
        (!url.searchParams.has('view') && !cookies.get(browserCookie))) ? 'phone' : requestedView;
      const selected = cookies.get(view === 'phone' ? phoneCookie : browserCookie);
      const username = accountCookie(selected)?.name ?? '';
      if (path === '/api/setup') return forward(request, '');
      const expected = file ? url.searchParams.get('account') : request.headers.get('x-account');
      if (expected !== null && expected !== username) throw error('The signed-in account changed. Open the inbox again.', 401);
      return forward(request, username, { view });
    } catch (failure) {
      if (failure.status) return json({ error: failure.message }, failure.status);
      console.error('PocketLink account operation failed', failure.name);
      return json({ error: 'PocketLink storage is temporarily unavailable.' }, 503);
    }
  };
}
