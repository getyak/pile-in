import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { publicIssues, repo, issueAPI } from './support-issues.mjs';
import { productGuide, triageSkill, topics, supportChapter } from './support-skills.mjs';
import { APIError } from './store.mjs';

export const feedbackActions = {
  'feedback-view': ['actorCode'],
  'feedback-send': ['actorCode', 'clientId', 'text'],
  'feedback-decide': ['actorCode', 'id', 'decision', 'reviewedTitle', 'reviewedBody', 'reviewedTarget'],
};
const model = 'gpt-6.2-sol';
const invalid = () => new APIError(400, 'feedback_invalid', 'Invalid feedback request.');
const conflict = () => new APIError(409, 'feedback_changed', 'Refresh the conversation before continuing.');
const clean = (text, limit) => typeof text === 'string' && text.trim() && text.length <= limit &&
  !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text) ? text.trim() : null;
function tool(name, description, properties = {}) {
  return { type: 'function', name, description, strict: true,
    parameters: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } };
}
const string = { type: 'string' };
function supportTools(chapters, list, read, mode) {
  if (mode === 'welcome') return [];
  const unread = list?.issues?.map(item => item.number).filter(n => !read.has(n)) ?? [];
  const targets = [...read.values()].filter(item => item?.canComment).map(item => item.number);
  return [
    chapters.length && tool('read_docs', 'Read a public product guide section. Use for setup, version and troubleshooting details.',
      { topic: { type: 'string', enum: chapters } }),
    !list && tool('list_issues', 'Check recent public open and closed reports before drafting. No search text is sent.'),
    unread.length && tool('read_issue', 'Read a listed issue and comments to verify a match.', { number: { type: 'integer', enum: unread } }),
    !mode && list && tool('draft_issue', 'Prepare a new issue for review. reply is private. Cannot publish.', { title: string, body: string, reply: string }),
    !mode && targets.length && tool('draft_comment', 'Propose new evidence on a verified open issue for review. Only body is public.', { number: { type: 'integer', enum: targets }, body: string, reply: string }),
  ].filter(Boolean);
}

export function officialFeedbackFromEnv(env) {
  if (env.PILE_IN_FEEDBACK !== '1') return;
  const key = env.PILE_IN_FEEDBACK_OPENAI_KEY;
  const token = env.PILE_IN_FEEDBACK_KUBBOT_TOKEN;
  const gh = env.PILE_IN_FEEDBACK_GH;
  if (!key || (gh && !gh.startsWith('/'))) throw new Error('Invalid Pile In feedback configuration');
  const proxy = env.PILE_IN_FEEDBACK_PROXY;
  if (proxy && !/^http:\/\/127\.0\.0\.1:\d+$/.test(proxy)) throw new Error('Invalid feedback proxy');
  const dispatcher = proxy && new (createRequire(import.meta.url)('undici').ProxyAgent)(proxy);
  const request = dispatcher ? (url, options) => fetch(url, { ...options, dispatcher }) : fetch;
  return { key, request, admin: env.PILE_IN_REGISTRATION_ADMIN, getToken: token ? async () => token : gh ? async () => {
    // Read only the explicitly configured Kubbot account. Never fall back to the active user.
    const result = await promisify(execFile)(gh, ['auth', 'token', '--hostname', 'github.com', '--user', 'kubbot'],
      { timeout: 5000, env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin' } });
    return result.stdout.trim();
  } : undefined };
}

export async function draftFeedback(key, input, request = fetch, github = publicIssues(request), community) {
  const history = [...input];
  const read = new Map();
  let list;
  const remaining = new Set(topics);
  for (;;) {
    const result = await request('https://api.openai.com/v1/responses', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, store: false, reasoning: { effort: 'low' }, input: history,
        instructions: (community?.instructions ?? triageSkill) + '\n' + productGuide, include: ['reasoning.encrypted_content'],
        tools: supportTools([...remaining], list, read, community?.mode), parallel_tool_calls: false }),
    });
    if (!result.ok) throw Error('Model unavailable');
    const data = await result.json();
    if (data.status !== 'completed') throw Error('Incomplete reply');
    const call = data.output.find(entry => entry.type === 'function_call');
    if (!call) {
      const reply = clean(data.output.filter(entry => entry.type === 'message').flatMap(entry => entry.content)
        .filter(part => part.type === 'output_text').map(part => part.text).join('\n'), 4000);
      if (!reply) throw Error('Missing reply');
      return { state: 'answered', reply };
    }
    if (community && (community.mode === 'welcome' || !['read_docs', 'list_issues', 'read_issue'].includes(call.name))) {
      throw Error('Not a community read');
    }
    const args = JSON.parse(call.arguments);
    // Expose each read once. The transcript retains its result for the entire turn.
    let output;
    if (call.name === 'read_docs' && remaining.delete(args.topic)) {
      output = supportChapter(args.topic) ?? { error: 'Document not available' };
    } else if (call.name === 'list_issues' && !list) {
      try { list = await github.list(); }
      catch { list = { unavailable: true }; }
      output = list;
    } else if (call.name === 'read_issue' && !read.has(args.number) && list?.issues?.some(item => item.number === args.number)) {
      try {
        const item = await github.read(args.number);
        read.set(item.number, item);
        const { version, ...details } = item;
        output = details;
      } catch {
        read.set(args.number, null);
        output = { error: 'Discussion unavailable' };
      }
    } else if (call.name === 'draft_issue' && list) {
      return prepareDraft(args);
    } else if (call.name === 'draft_comment' && read.get(args.number)?.canComment) {
      return prepareDraft(args, read.get(args.number));
    } else throw Error('Invalid tool or target');
    history.push(...data.output, { type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(output) });
  }
}

function prepareDraft(args, target) {
  const title = target ? 'GitHub #' + target.number : clean(args.title, 180);
  const body = clean(args.body, 6000)?.replace(/^\*\*([^*\n]+)\*\*$/gm, '$1');
  const reply = clean(args.reply, 4000);
  if (!title || !body || title.includes('\n') ||
      /@|https?:|www\.|!\[|[<>]|\/(?:Users|home)\/|(?:gh[pousr]_|sk-|github_pat_)\S+|bearer\s+\S+|(?:password|token|secret|api.key)\s*[:=]/i.test(title + '\n' + body)) {
    throw new Error('Review personal data');
  }
  return target ? { state: 'comment_draft', title, body, reply, issue: target.number, version: target.version }
    : { state: 'draft', title, body, reply };
}

export async function kubbotHeaders(getToken, request = fetch) {
  const headers = { Authorization: 'Bearer ' + await getToken(), Accept: 'application/vnd.github+json',
    'User-Agent': 'Pile-In-Feedback', 'Content-Type': 'application/json' };
  const user = await request('https://api.github.com/user', {
    headers, redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  if (!user.ok || (await user.json()).login?.toLowerCase() !== 'kubbot') throw new Error('Check Kubbot identity');
  return headers;
}

export class Feedback {
  constructor(directory, config) {
    this.db = directory.db;
    this.directory = directory;
    this.config = config;
    this.request = config.request ?? fetch;
    this.github = publicIssues(this.request, config.getToken ? () => kubbotHeaders(config.getToken, this.request) : undefined);
    this.tasks = new Set();
    this.db.exec("CREATE TABLE IF NOT EXISTS pile_feedback (seq INTEGER PRIMARY KEY, owner TEXT NOT NULL REFERENCES friend_accounts(code), id TEXT NOT NULL, client_id TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, state TEXT NOT NULL, reply TEXT, title TEXT, body TEXT, url TEXT, UNIQUE(owner,id), UNIQUE(owner,client_id))");
    this.db.exec('CREATE INDEX IF NOT EXISTS pile_feedback_history ON pile_feedback(owner,seq)');
    const columns = this.db.prepare('PRAGMA table_info(pile_feedback)').all();
    if (!columns.some(c => c.name === 'issue')) this.db.exec('ALTER TABLE pile_feedback ADD COLUMN issue INTEGER');
    if (!columns.some(c => c.name === 'version')) this.db.exec('ALTER TABLE pile_feedback ADD COLUMN version TEXT');
    if (!columns.some(c => c.name === 'publish_error')) this.db.exec('ALTER TABLE pile_feedback ADD COLUMN publish_error TEXT');
    // A crash after POST may have created the issue. Never replay an uncertain write.
    this.db.exec("UPDATE pile_feedback SET state='uncertain' WHERE state='publishing'; UPDATE pile_feedback SET state='failed' WHERE state='thinking'");
  }

  activity(owner) {
    // Registration alerts belong to the administrator, not to their support conversation.
    const last = this.db.prepare(`SELECT created_at, substr(coalesce(nullif(reply,''),text),1,160) AS body,
      length(coalesce(reply,'')) AS replied FROM pile_feedback WHERE owner=? AND state<>'registration' ORDER BY seq DESC LIMIT 1`).get(owner);
    return last ? { feedbackAt: last.created_at, feedbackPreview: { kind: 'text', text: last.body, mine: !last.replied } }
      : { feedbackAt: 0 };
  }

  view(owner) {
    const items = this.db.prepare(`
      SELECT id,text,created_at AS createdAt,state,reply,title,body,url,issue,publish_error AS publishError FROM pile_feedback
      WHERE owner=? AND (state<>'registration' OR ?=1) ORDER BY seq DESC LIMIT 40
    `).all(owner, Number(owner === this.config.admin)).reverse();
    return { items, canPublish: Boolean(this.config.getToken) };
  }

  start(owner, id, operation, fallback) {
    const task = operation().catch(() => ({ state: fallback })).then(result => {
      const { state, title, body, reply, url, issue, version, publishError } = result;
      this.db.prepare('UPDATE pile_feedback SET state=?,title=coalesce(?,title),body=coalesce(?,body),reply=coalesce(?,reply),url=?,issue=coalesce(?,issue),version=coalesce(?,version),publish_error=? WHERE owner=? AND id=?')
        .run(state, title ?? null, body ?? null, reply ?? null, url ?? null, issue ?? null, version ?? null, publishError ?? null, owner, id);
      this.directory.bump(owner);
    }).finally(() => this.tasks.delete(task));
    this.tasks.add(task);
    task.catch(() => {});
  }

  act(owner, input) {
    if (input.action === 'feedback-view') return this.view(owner);
    if (input.action === 'feedback-send') {
      const text = clean(input.text, 4000), client = clean(input.clientId, 128);
      if (!text || !client || client.length < 8) throw invalid();
      const old = this.db.prepare('SELECT text FROM pile_feedback WHERE owner=? AND client_id=?').get(owner, client);
      if (old && old.text !== text) throw conflict();
      if (old) return this.view(owner);
      const id = randomUUID();
      this.directory.transaction(() => {
        if (this.db.prepare("SELECT 1 FROM pile_feedback WHERE owner=? AND state IN ('thinking','publishing')").get(owner)) throw conflict();
        this.db.prepare("UPDATE pile_feedback SET state='superseded',publish_error=NULL WHERE owner=? AND state IN ('draft','comment_draft')").run(owner);
        this.db.prepare("INSERT INTO pile_feedback (owner,id,client_id,text,created_at,state) VALUES (?,?,?,?,?,'thinking')")
          .run(owner, id, client, text, this.directory.clock());
      });
      const inputRows = [];
      for (const item of this.view(owner).items.slice(-10)) {
        if (item.state === 'registration') continue;
        inputRows.push({ role: 'user', content: item.text });
        if (item.reply || item.title) inputRows.push({ role: 'assistant', content: [item.reply, item.title, item.body].filter(Boolean).join('\n') });
        if (['published','cancelled','uncertain'].includes(item.state)) inputRows.length = 0;
      }
      this.start(owner, id, () => draftFeedback(this.config.key, inputRows, this.request, this.github), 'failed');
    } else {
      const { id, decision } = input;
      if (!clean(id, 64) || !['confirm','cancel'].includes(decision)) throw invalid();
      const item = this.db.prepare('SELECT * FROM pile_feedback WHERE owner=? AND id=?').get(owner, id);
      if (!item) throw conflict();
      if (!['draft','comment_draft'].includes(item.state)) {
        if (['cancelled','published','publishing','uncertain'].includes(item.state)) return this.view(owner);
        throw conflict();
      }
      const publish = decision === 'confirm';
      // Clients may redact sensitive strings. Never publish bytes that differed from the card.
      if (publish && (!this.config.getToken || input.reviewedTitle !== item.title || input.reviewedBody !== item.body)) throw conflict();
      const target = item.issue ? 'comment:' + repo + '#' + item.issue : undefined;
      if (publish && (input.reviewedTarget !== target || Boolean(item.issue) !== (item.state === 'comment_draft'))) throw conflict();
      if (!this.db.prepare("UPDATE pile_feedback SET state=?,publish_error=NULL WHERE owner=? AND id=? AND state=?")
        .run(publish ? 'publishing' : 'cancelled', owner, id, item.state).changes) throw conflict();
      if (publish) this.start(owner, id, () => this.publish(item), 'uncertain');
    }
    this.directory.bump(owner);
    return this.view(owner);
  }

  async publish({ state, title, body, issue: target, version }) {
    let headers;
    try { headers = await kubbotHeaders(this.config.getToken, this.request); }
    catch { return { state, publishError: 'unavailable' }; }
    if (target) {
      let current;
      try { current = await this.github.read(target, true); }
      catch { return { state, publishError: 'unavailable' }; }
      if (!current.canComment || current.version !== version) return { state: 'changed' };
    }
    const result = await this.request(target ? issueAPI + '/' + target + '/comments' : issueAPI, {
      method: 'POST', redirect: 'error', headers, signal: AbortSignal.timeout(30000),
      body: JSON.stringify(target ? { body } : { title, body }),
    });
    if (result.status >= 400 && result.status < 500) return { state, publishError: 'rejected' };
    if (result.status !== 201) return { state: 'uncertain' };
    this.github.clear();
    const issue = await result.json();
    if (target) {
      if (issue.issue_url !== issueAPI + '/' + target || !Number.isSafeInteger(issue.id) || issue.id < 1 ||
          issue.user?.login?.toLowerCase() !== 'kubbot') return { state: 'uncertain' };
      return { state: 'published', url: 'https://github.com/' + repo + '/issues/' + target + '#issuecomment-' + issue.id };
    }
    if (!Number.isSafeInteger(issue.number) || issue.number < 1 || issue.user?.login?.toLowerCase() !== 'kubbot') return { state: 'uncertain' };
    return { state: 'published', url: 'https://github.com/' + repo + '/issues/' + issue.number };
  }

  registration(code, kind) {
    const admin = this.config.admin;
    if (!admin || admin === code || !this.db.prepare('SELECT 1 FROM friend_accounts WHERE code=?').get(admin)) return;
    const count = this.db.prepare('SELECT count(*) AS total FROM friend_accounts').get().total;
    const id = randomUUID();
    const source = ['iphone','ipad','mac','browser'].includes(kind) ? kind : 'other';
    this.db.prepare("INSERT INTO pile_feedback (owner,id,client_id,text,created_at,state) VALUES (?,?,?,?,?,'registration')")
      .run(admin, id, id, String(count) + ' · ' + source, this.directory.clock());
    this.directory.mobilePush.enqueue(admin, { kind: 'registration', eventId: id, noticeId: id });
    this.directory.bump(admin);
  }
}
