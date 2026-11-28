import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { accountHandler } from './lib/accounts.js';
import { sqliteStore } from './lib/sqlite.js';

const data = new URL('./.pocketlink/', import.meta.url);
const keyPath = new URL('setup-key', data);
await mkdir(data, { recursive: true });
if (!process.env.POCKETLINK_SETUP_KEY) {
  try {
    await writeFile(keyPath, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}
const setupKey = process.env.POCKETLINK_SETUP_KEY ?? (await readFile(keyPath, 'utf8')).trim();
const store = sqliteStore(new URL('local.sqlite', data));
const handle = accountHandler({ store, setupKey, secure: false });
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/phone', ['index.html', 'text/html; charset=utf-8']],
  ['/phone/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]
]);
const config = JSON.parse(await readFile(new URL('./vercel.json', import.meta.url)));
const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }) => [key, value]));
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);

createServer(async (incoming, outgoing) => {
  const authority = incoming.headers.host;
  if (!['127.0.0.1:' + port, 'localhost:' + port].includes(authority)) {
    outgoing.writeHead(400).end();
    return;
  }
  const url = new URL(incoming.url, 'http://' + authority);
  try {
    if (url.pathname === '/api/pocket') {
      const options = { method: incoming.method, headers: incoming.headers };
      if (!['GET', 'HEAD'].includes(incoming.method)) {
        options.duplex = 'half';
        options.body = Readable.toWeb(incoming);
      }
      const response = await handle(new Request(url, options));
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
      else outgoing.end();
      return;
    }
    const file = files.get(url.pathname);
    if (!file || !['GET', 'HEAD'].includes(incoming.method)) {
      outgoing.writeHead(404, headers).end('Page not found');
      return;
    }
    const [name, type] = file;
    const contents = await readFile(new URL('./public/' + name, import.meta.url));
    outgoing.writeHead(200, { ...headers, 'Content-Type': type, 'Cache-Control': 'no-store' });
    outgoing.end(incoming.method === 'HEAD' ? undefined : contents);
  } catch (error) {
    if (outgoing.destroyed) return;
    if (!outgoing.headersSent) outgoing.writeHead(500, headers);
    outgoing.end('Unable to open PocketLink.');
  }
}).listen(port, host, () => {
  console.log('PocketLink is running at http://' + host + ':' + port);
  if (!process.env.POCKETLINK_SETUP_KEY) console.log('Local setup key saved to .pocketlink/setup-key');
});

