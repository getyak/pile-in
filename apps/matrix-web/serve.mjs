import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The production tunnel terminates TLS at Cloudflare and preserves the Host
// header. These two site documents keep the old hostname working after rebrand.
export const pileInSites = new Map([
  ['encrypted.pilein.im', { directory: 'dist', parent: 'https://app.pilein.im' }],
  ['agentroom-encrypted.roamorrow.com', { directory: 'legacy-dist', parent: 'https://agentroom-friends.roamorrow.com' }],
]);

export async function readSites(release, definitions = pileInSites) {
  const sites = new Map();
  for (const [host, value] of definitions) {
    const site = { ...value, root: join(release, value.directory) };
    const rules = (await readFile(join(site.root, '_headers'), 'utf8')).split('\n');
    if (rules.shift() !== '/*') throw new Error('Expected site-wide encrypted Web policy');
    site.headers = Object.fromEntries(rules.map(line => line.trim()).filter(Boolean).map(line => {
      const separator = line.indexOf(':');
      if (separator < 1) throw new Error('Invalid encrypted Web header');
      return [line.slice(0, separator), line.slice(separator + 1).trim()];
    }));
    const frame = site.headers['Content-Security-Policy']?.split('; ').at(-1);
    if (frame !== 'frame-ancestors ' + site.parent || site.headers['Cache-Control'] !== 'no-store' ||
        site.headers['X-Content-Type-Options'] !== 'nosniff') throw new Error('Invalid encrypted Web site policy');
    sites.set(host, site);
  }
  return sites;
}

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2' };

function acceptsGzip(value = '') {
  for (const option of value.split(',')) {
    const [encoding, ...parameters] = option.trim().toLowerCase().split(';');
    if (encoding.trim() !== 'gzip') continue;
    const quality = parameters.map(parameter => /^\s*q\s*=\s*(.*)$/.exec(parameter)).find(Boolean);
    if (!quality) return true;
    return /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(quality[1]) && Number(quality[1]) > 0;
  }
  return false;
}

export function createEncryptedWebServer(sites, { log = console.error } = {}) {
  const serve = async (request, response) => {
    const site = sites.get(request.headers.host);
    if (!site) return response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
    if (!['GET', 'HEAD'].includes(request.method)) {
      return response.writeHead(405, { ...site.headers, Allow: 'GET, HEAD' }).end();
    }
    const path = (request.url ?? '/').split('?', 1)[0];
    const file = path === '/' ? 'index.html' : /^\/assets\/[a-zA-Z0-9._-]+$/.test(path) && path.slice(1);
    const type = file && mime[extname(file)];
    if (!type) return response.writeHead(404, site.headers).end();
    const filename = join(site.root, file);
    const info = await stat(filename).catch(() => undefined);
    // A missing file is an ordinary 404, never an exception that stops this server.
    if (!info?.isFile()) return response.writeHead(404, site.headers).end();
    const wasm = extname(file) === '.wasm';
    const compressed = wasm && acceptsGzip(request.headers['accept-encoding'])
      ? await stat(filename + '.gz').catch(() => undefined) : undefined;
    const gzip = Boolean(compressed?.isFile());
    response.writeHead(200, { ...site.headers, 'Content-Type': type,
      ...(wasm && { Vary: 'Accept-Encoding' }), ...(gzip && { 'Content-Encoding': 'gzip' }),
      'Content-Length': gzip ? compressed.size : info.size });
    if (request.method === 'HEAD') return response.end();
    const stream = createReadStream(gzip ? filename + '.gz' : filename);
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
  };
  const server = createServer({ keepAliveTimeout: 10_000 }, (request, response) => {
    void serve(request, response).catch(error => {
      log('encrypted Web request failed:', error);
      if (!response.headersSent) response.writeHead(500, { 'Cache-Control': 'no-store' });
      response.destroy();
    });
  });
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  return server;
}

async function main() {
  const [release, portText] = process.argv.slice(2);
  const port = Number(portText);
  if (!release || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('usage: serve.mjs <release-root> <port>');
  const sites = await readSites(release);
  const server = createEncryptedWebServer(sites);
  server.listen(port, '127.0.0.1', () => console.log(`encrypted Web listening on 127.0.0.1:${port}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
