import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The production tunnel terminates TLS at Cloudflare and preserves the Host
// header. These two site documents keep the old hostname working after rebrand.
export const pileInSites = new Map([
  ['encrypted.pilein.im', { directory: 'dist', parent: 'https://app.pilein.im' }],
  ['agentroom-encrypted.roamorrow.com', { directory: 'legacy-dist', parent: 'https://agentroom-friends.roamorrow.com' }],
]);

async function listSiteFiles(root) {
  const files = new Map();
  const index = join(root, 'index.html');
  const indexInfo = await stat(index).catch(() => undefined);
  if (indexInfo?.isFile()) files.set('/', { path: index, size: indexInfo.size, type: 'text/html; charset=utf-8' });
  const directory = join(root, 'assets');
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !/^[a-zA-Z0-9._-]+$/.test(entry.name)) continue;
    const filename = join(directory, entry.name), info = await stat(filename).catch(() => undefined);
    const type = mime[extname(entry.name)];
    if (!info?.isFile() || !type) continue;
    const wasm = extname(entry.name) === '.wasm';
    const compressed = wasm ? await stat(filename + '.gz').catch(() => undefined) : undefined;
    files.set('/assets/' + entry.name, { path: filename, size: info.size, type,
      ...(compressed?.isFile() && { gzipPath: filename + '.gz', gzipSize: compressed.size }) });
  }
  return files;
}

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
    for (const parameter of parameters) {
      const separator = parameter.indexOf('=');
      if (separator < 0 || parameter.slice(0, separator).trim() !== 'q') continue;
      const text = parameter.slice(separator + 1).trim();
      if (text === '1') return true;
      if (text === '0' || !text.startsWith('0.') || text.length > 5) return false;
      const digits = text.slice(2);
      if (!digits || [...digits].some(character => character < '0' || character > '9')) return false;
      return Number(text) > 0;
    }
    return true;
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
    // Only files discovered from this site's own build directory are reachable.
    // The request path is a map key, never a filesystem path. Re-list per request
    // so replacing dist without restarting never serves a stale content length.
    const file = (await listSiteFiles(site.root)).get(path);
    if (!file) return response.writeHead(404, site.headers).end();
    const gzip = Boolean(file.gzipPath && acceptsGzip(request.headers['accept-encoding']));
    response.writeHead(200, { ...site.headers, 'Content-Type': file.type,
      ...(file.type === 'application/wasm' && { Vary: 'Accept-Encoding' }), ...(gzip && { 'Content-Encoding': 'gzip' }),
      'Content-Length': gzip ? file.gzipSize : file.size });
    if (request.method === 'HEAD') return response.end();
    const stream = createReadStream(gzip ? file.gzipPath : file.path);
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
