// Releases are currently prereleases, which GitHub's /latest URL skips.
const releases = 'https://github.com/getyak/pile-in/releases';
const feed = 'https://api.github.com/repositories/1454990006/releases?per_page=20';

export function macArchive(rows) {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    const tag = row?.tag_name;
    if (row?.draft !== false || typeof tag !== 'string' || !/^v\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/.test(tag)) continue;
    const name = `Pile-In-Core-${tag.slice(1)}-macOS-arm64-update.zip`;
    const url = `${releases}/download/${tag}/${name}`;
    if (Array.isArray(row.assets) && row.assets.some(asset => asset?.name === name &&
        asset.state === 'uploaded' && asset.size > 0 && asset.browser_download_url === url)) return url;
  }
}

export function macDownloadResolver(read = fetch, now = Date.now) {
  let pending, cached, expires = 0;
  async function refresh() {
    try {
      const response = await read(feed, { signal: AbortSignal.timeout(5000), redirect: 'error',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Pile-In-Web' } });
      if (response.ok) cached = macArchive(await response.json());
    } catch { /* Use the last known release or the official release page. */ }
    expires = now() + 5 * 60_000;
    return cached || releases;
  }
  return () => {
    if (now() < expires) return cached || releases;
    return pending ??= refresh().finally(() => { pending = undefined; });
  };
}

export const macDownload = macDownloadResolver();
