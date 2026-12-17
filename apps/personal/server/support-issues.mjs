import { createHash } from 'node:crypto';

export const repo = 'getyak/pile-in';
export const issueAPI = 'https://api.github.com/repos/' + repo + '/issues';
const valid = value => Number.isSafeInteger(value) && value > 0;
const summary = item => {
  if (!valid(item.number) || item.pull_request || item.url !== issueAPI + '/' + item.number ||
      typeof item.title !== 'string' || !['open', 'closed'].includes(item.state)) throw Error('Invalid issue');
  return { number: item.number, state: item.state, title: item.title, updated: item.updated_at };
};

// Only fixed public search and issue endpoints. Never forward user text or follow redirects.
export function publicIssues(request, auth) {
  const cache = new Map();
  async function get(url) {
    const res = await request(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: auth ? await auth() : { Accept: 'application/vnd.github+json', 'User-Agent': 'Pile-In-Feedback' } });
    if (!res.ok) throw Error('Issue lookup unavailable');
    return res.json();
  }
  function cached(key, read) {
    const prior = cache.get(key);
    if (prior && prior.until > Date.now()) return prior.promise;
    const entry = { until: Date.now() + 120000, promise: read() };
    cache.set(key, entry);
    entry.promise.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
    return entry.promise;
  }
  const list = () => cached('list', async () => {
    const data = await get('https://api.github.com/search/issues?q=repo%3Agetyak%2Fpile-in+is%3Aissue+is%3Apublic&sort=updated&order=desc&per_page=100');
    return { partial: data.incomplete_results || data.total_count > data.items.length, issues: data.items.map(summary) };
  });
  async function read(number, fresh = false) {
    if (!valid(number)) throw Error('Invalid issue number');
    const path = issueAPI + '/' + number;
    const load = async () => {
      const item = await get(path);
      const info = summary(item);
      if (info.number !== number || !Number.isSafeInteger(item.comments) || item.comments < 0 || !info.updated) throw Error('Invalid issue');
      const comments = item.comments ? await get(path + '/comments?per_page=100') : [];
      if (!Array.isArray(comments) || comments.some(c => c.issue_url !== path)) throw Error('Invalid discussion');
      const version = createHash('sha256').update(JSON.stringify([info, item.body, item.locked, item.comments,
        comments.map(c => [c.id, c.updated_at, c.body])])).digest('hex');
      // Do not propose a comment on a truncated discussion.
      const discussion = JSON.stringify({ body: item.body, comments: comments.map(c => c.body) });
      const partial = comments.length !== item.comments || discussion.length > 32000;
      return { ...info, version, partial, canComment: !partial && item.state === 'open' && item.locked === false,
        discussion: discussion.slice(0, 32000) };
    };
    if (!fresh) return cached(number, load);
    cache.clear();
    return load();
  }
  return { list, read, clear: () => cache.clear() };
}
