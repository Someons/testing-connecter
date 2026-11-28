import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

const MAX_FILE = 3 * 1024 ** 2;
const MAX_STORAGE = 30 * 1024 ** 2;
const MAX_ITEMS = 150;
const MAX_NOTE = 8000;
const CODE_AGE = 2 * 60_000;
const BROWSER_AGE = 15 * 60_000;
const PHONE_AGE = 365 * 24 * 60 * 60_000;
const mediaTypes = {
  image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/x-icon'],
  video: ['video/mp4', 'video/webm', 'video/quicktime'],
  audio: ['audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/webm', 'audio/flac']
};
const digest = value => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const equal = (a, b) => timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
export const error = (message, status) => Object.assign(new Error(message), { status });
const sum = items => items.reduce((size, item) => size + item.size, 0);
const empty = () => ({ revision: '', phone: null, code: null, sessions: [], items: [] });

const common = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin'
};
export function json(data, status = 200, cookie) {
  const headers = new Headers(common);
  if (cookie) headers.set('Set-Cookie', cookie);
  return Response.json(data, { status, headers });
}

async function body(request, limit) {
  const length = Number(request.headers.get('content-length'));
  if (length > limit) throw error('This upload is too large.', 413);
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts, size);
    size += value.length;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      throw error('This upload is too large.', 413);
    }
    parts.push(value);
  }
}

export async function readJson(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    throw error('Expected a JSON request.', 415);
  }
  const raw = await body(request, 64 * 1024);
  let data;
  try { data = JSON.parse(raw.toString('utf8')); } catch { throw error('Invalid request.', 400); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw error('Invalid request.', 400);
  return data;
}

const clean = (value, max) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';

function addItem(state, item, maxStorage) {
  if (state.items.length >= MAX_ITEMS) throw error('Inbox is full. Remove an item first.', 409);
  if (sum(state.items) + item.size > maxStorage) throw error('Storage is full. Remove an item first.', 409);
  state.items.unshift(item);
}

function fileResponse(request, item, data, download) {
  const bytes = Buffer.from(data, 'base64');
  const filename = encodeURIComponent(item.name.toWellFormed()).replace(/['()*]/g, c =>
    '%' + c.charCodeAt(0).toString(16));
  const headers = new Headers({
    ...common,
    'Content-Type': download || item.kind === 'file' ? 'application/octet-stream' : item.mime,
    'Content-Disposition': (download || item.kind === 'file' ? 'attachment' : 'inline') +
      "; filename*=UTF-8''" + filename,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Accept-Ranges': 'bytes'
  });
  const range = request.headers.get('range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match?.[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match?.[2]));
    const end = match?.[1] && match?.[2] ? Math.min(bytes.length - 1, Number(match[2])) : bytes.length - 1;
    if (!match || start > end || start >= bytes.length) {
      headers.set('Content-Range', 'bytes */' + bytes.length);
      return new Response(null, { status: 416, headers });
    }
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + bytes.length);
    headers.set('Content-Length', end - start + 1);
    return new Response(bytes.subarray(start, end + 1), { status: 206, headers });
  }
  headers.set('Content-Length', bytes.length);
  return new Response(bytes, { headers });
}

export function protectWrite(request) {
  const origin = request.headers.get('origin');
  if (request.headers.get('x-pocket') !== '1' || (origin && origin !== new URL(request.url).origin) ||
      request.headers.get('sec-fetch-site') === 'cross-site') throw error('Request blocked.', 403);
}

export const cookieNames = secure => ({
  phone: secure ? '__Host-pocket_phone' : 'pocket_phone',
  browser: secure ? '__Host-pocket_browser' : 'pocket_browser'
});

export function createHandler({ store, setupKey, secure, clock = Date.now, managedAccount, maxStorage = MAX_STORAGE }) {
  const keyHash = typeof setupKey === 'string' ? digest(setupKey) : null;
  const enrolled = (state, now) => Boolean(state.phone?.expires > now &&
    (managedAccount || state.phone.keyHash === keyHash));
  const { phone: phoneCookie, browser: desktopCookie } = cookieNames(secure);
  const phoneAge = managedAccount ? 30 * 24 * 60 * 60_000 : PHONE_AGE;
  const cookie = (name, value, age) => name + '=' + value +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + Math.floor(age / 1000) + (secure ? '; Secure' : '');

  function identify(request, state, now) {
    const cookies = new Map((request.headers.get('cookie') || '').split(/;\s*/)
      .map(part => part.split('=', 2)));
    const phone = cookies.get(phoneCookie);
    const browser = cookies.get(desktopCookie);
    if (!enrolled(state, now)) return { phone: false, browser: undefined };
    const browserHash = browser && digest(browser);
    return {
      phone: Boolean(phone && state.phone?.expires > now && equal(digest(phone), state.phone.hash)),
      browser: browserHash && state.sessions.find(s => s.expires > now && equal(browserHash, s.hash))
    };
  }

  async function update(mutator) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const raw = await store.read();
      const state = raw ? JSON.parse(raw) : empty();
      const now = clock();
      state.sessions = state.sessions.filter(session => session.expires > now);
      if (state.code?.expires <= now) state.code = null;
      const result = mutator(state, now);
      if (!result.change) return result.response;
      state.revision = randomUUID();
      const next = JSON.stringify(state);
      if (managedAccount && Buffer.byteLength(next) > 512 * 1024 && next.length >= (raw?.length ?? 0)) {
        throw error('Inbox metadata is full. Remove an item first.', 409);
      }
      if (await store.commit(raw, next, result.file)) return result.response;
    }
    throw error('Inbox is busy. Try again in a moment.', 503);
  }

  async function handle(request, { issuePhone = false } = {}) {
    const url = new URL(request.url);
    const path = url.searchParams.get('path');
    const method = request.method;
    const view = request.headers.get('x-view') === 'phone' ? 'phone' : 'desktop';
    if (!store || (!managedAccount && (typeof setupKey !== 'string' || setupKey.length < 32 || setupKey.length > 80))) {
      throw error('PocketLink is waiting for its storage and setup key to be configured.', 503);
    }
    if (method !== 'GET') protectWrite(request);

    const itemPath = /^\/api\/items\/([a-f0-9-]{36})(\/file)?$/.exec(path ?? '');
    if (method === 'GET') {
      const raw = await store.read();
      const state = raw ? JSON.parse(raw) : empty();
      const now = clock();
      const { phone, browser } = identify(request, state, now);
      const role = view === 'phone' ? (phone ? 'phone' : null) : (browser ? 'desktop' : null);
      const me = {
        role, enrolled: enrolled(state, now),
        expires: role === 'desktop' ? browser.expires : null, secure, maxFile: MAX_FILE,
        activeCodeExpires: phone && state.code?.expires > now ? state.code.expires : null,
        ...(role && managedAccount ? { username: managedAccount } : {})
      };
      if (path === '/api/me') return json(me);
      if (itemPath?.[2]) {
        if (!phone && !browser) throw error('Sign in to open this file.', 401);
        const item = state.items.find(item => item.id === itemPath[1] && item.file);
        const data = item && await store.file(item.id);
        if (!data) throw error('File not found.', 404);
        return fileResponse(request, item, data, url.searchParams.get('download') === '1');
      }
      if (!role) throw error('Sign in to continue.', 401);
      const inbox = () => ({ items: state.items, used: sum(state.items), maxStorage });
      const sessions = () => state.sessions.filter(s => s.expires > now)
        .map(({ id, label, created, expires }) => ({ id, label, created, expires }));
      if (path === '/api/items') return json(inbox());
      if (path === '/api/sessions' && role === 'phone') return json({ sessions: sessions() });
      if (path === '/api/snapshot') return json({ me, ...inbox(), sessions: role === 'phone' ? sessions() : [] });
      throw error('Page not found.', 404);
    }

    if (method === 'DELETE' && itemPath && !itemPath[2]) {
      return update((state, now) => {
        if (view !== 'phone' || !identify(request, state, now).phone) throw error('Phone access is required.', 401);
        const index = state.items.findIndex(item => item.id === itemPath[1]);
        if (index === -1) throw error('Item not found.', 404);
        const [item] = state.items.splice(index, 1);
        return { change: true, response: json({ ok: true }),
          file: item.file ? { operation: 'delete', id: item.id } : undefined };
      });
    }

    if (method !== 'POST') throw error('Method not allowed.', 405);
    let data;
    let file;
    if (path === '/api/upload') {
      const raw = await store.read();
      const readers = identify(request, raw ? JSON.parse(raw) : empty(), clock());
      if (!(view === 'phone' ? readers.phone : readers.browser)) throw error('Sign in to continue.', 401);
      file = await body(request, MAX_FILE);
      if (!file.length) throw error('Choose a file with content.', 400);
      try { data = { name: decodeURIComponent(request.headers.get('x-file-name') ?? '') }; }
      catch { throw error('Invalid file name.', 400); }
    } else {
      data = await readJson(request);
    }

    return update((state, now) => {
      const { phone, browser } = identify(request, state, now);
      if (issuePhone && managedAccount && view === 'phone') {
        const token = secret();
        state.phone = { hash: digest(token), expires: now + phoneAge };
        state.sessions = [];
        state.code = null;
        return { change: true, response: json({ ok: true }, 200, cookie(phoneCookie, token, phoneAge)) };
      }
      if (path === '/api/setup') {
        if (view !== 'phone') throw error('Open the phone setup page.', 403);
        if (typeof data.key !== 'string' || !equal(data.key, setupKey)) throw error('The setup key is incorrect.', 401);
        if (enrolled(state, now)) throw error('A phone is already enrolled.', 409);
        const token = secret();
        state.phone = { hash: digest(token), keyHash, expires: now + PHONE_AGE };
        state.sessions = [];
        state.code = null;
        return { change: true, response: json({ ok: true }, 201, cookie(phoneCookie, token, PHONE_AGE)) };
      }
      if (path === '/api/login') {
        if (view !== 'desktop') throw error('Open the browser access page.', 403);
        if (typeof data.code !== 'string' || !/^\d{6}$/.test(data.code) || !state.code ||
            !enrolled(state, now)) throw error('Enter a current six-digit code from your phone.', 401);
        if (!equal(digest(state.code.salt + data.code), state.code.hash)) {
          if (++state.code.attempts >= 8) state.code = null;
          return { change: true, response: json({ error: 'Code incorrect. Check your phone or generate a new code.' }, 401) };
        }
        if (state.sessions.length >= 20) throw error('Lock another browser first.', 409);
        const token = secret();
        const expires = now + BROWSER_AGE;
        state.sessions.push({ id: randomUUID(), hash: digest(token), label: clean(data.label, 60) || 'Browser',
          created: now, expires });
        state.code = null;
        return { change: true, response: json({ expires }, 200, cookie(desktopCookie, token, BROWSER_AGE)) };
      }

      const authorized = view === 'phone' ? phone : browser;
      if (!authorized) throw error('Sign in to continue.', 401);
      const source = view === 'phone' ? 'Phone' : 'Browser';
      if (path === '/api/logout' && browser && view === 'desktop') {
        state.sessions = state.sessions.filter(s => s.id !== browser.id);
        return { change: true, response: json({ ok: true }, 200, cookie(desktopCookie, '', 0)) };
      }
      if (path === '/api/code' && phone && view === 'phone') {
        const code = String(randomInt(1_000_000)).padStart(6, '0');
        const salt = secret();
        const expires = now + CODE_AGE;
        state.code = { salt, hash: digest(salt + code), expires, attempts: 0 };
        return { change: true, response: json({ code, expires }) };
      }
      if (path === '/api/revoke' && phone && view === 'phone') {
        if (data.all === true) {
          state.sessions = [];
          state.code = null;
        } else if (typeof data.id === 'string') {
          state.sessions = state.sessions.filter(s => s.id !== data.id);
        } else {
          throw error('Choose a browser to lock.', 400);
        }
        return { change: true, response: json({ ok: true }) };
      }
      if (path === '/api/unpair' && phone && view === 'phone') {
        state.phone = null;
        state.code = null;
        state.sessions = [];
        return { change: true, response: json({ ok: true }, 200, cookie(phoneCookie, '', 0)) };
      }
      if (path === '/api/text') {
        const text = typeof data.text === 'string' ? data.text.trim() : '';
        if (!text || text.length > MAX_NOTE) throw error('Enter between 1 and 8,000 characters.', 400);
        let link;
        if (!/\s/u.test(text) && /^https?:\/\//i.test(text)) {
          try { link = new URL(text); } catch { /* Keep malformed URLs as notes. */ }
        }
        const item = { id: randomUUID(), kind: link ? 'link' : 'text',
          name: clean(data.title, 120) || link?.hostname || 'Text note', text,
          created: now, source, size: Buffer.byteLength(text) };
        addItem(state, item, maxStorage);
        return { change: true, response: json({ item }, 201) };
      }
      if (path === '/api/upload') {
        const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        const kind = Object.keys(mediaTypes).find(category => mediaTypes[category].includes(type)) || 'file';
        const mime = kind === 'file' ? 'application/octet-stream' : type;
        const name = clean(data.name, 180).replace(/[\\/]/g, '_') || 'Untitled file';
        const item = { id: randomUUID(), kind, mime, name, created: now, source, size: file.length, file: true };
        addItem(state, item, maxStorage);
        return { change: true, response: json({ item }, 201),
          file: { operation: 'put', id: item.id, data: file.toString('base64') } };
      }
      throw error('Action not available.', 404);
    });
  }

  return async (request, options) => {
    try {
      return await handle(request, options);
    } catch (failure) {
      if (failure.status) return json({ error: failure.message }, failure.status);
      console.error('PocketLink storage operation failed', failure.name);
      return json({ error: 'PocketLink storage is temporarily unavailable.' }, 503);
    }
  };
}
