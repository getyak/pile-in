import assert from 'node:assert/strict';
import test from 'node:test';
import { macArchive, macDownloadResolver } from './mac-download.mjs';

const releases = 'https://github.com/getyak/pile-in/releases';
const tag = 'v0.2.0-alpha.42';
const name = 'Pile-In-Core-0.2.0-alpha.42-macOS-arm64-update.zip';
const url = `${releases}/download/${tag}/${name}`;
const asset = { name, size: 1024, state: 'uploaded', browser_download_url: url };
const row = { draft: false, tag_name: tag, assets: [asset] };

test('only public Core Apple Silicon archives on the release are linked', () => {
  const invalid = [{ ...row, draft: true }, { ...row, assets: [{ ...asset, state: 'open' }] },
    { ...row, assets: [{ ...asset, browser_download_url: 'https://example.test/' }] },
    { ...row, assets: [{ ...asset, name: name.replace('arm64', 'x64') }] }];
  assert.equal(macArchive(invalid), undefined);
  assert.equal(macArchive([...invalid, row]), url);
});

test('download lookup shares requests, recovers after failure and retains a known release during outages', async () => {
  let requests = 0, now = 0;
  const lookup = macDownloadResolver(async () => {
    if (++requests !== 2) throw new Error('offline');
    return Response.json([row]);
  }, () => now);
  assert.deepEqual(await Promise.all([lookup(), lookup()]), [releases, releases]);
  assert.equal(requests, 1);
  now += 310_000;
  assert.equal(await lookup(), url);
  assert.equal(await lookup(), url);
  now += 310_000;
  assert.equal(await lookup(), url);
  assert.equal(requests, 3);
});
