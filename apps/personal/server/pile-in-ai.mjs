import { responsesEndpoint } from './official-openai.mjs';
import { botSkills } from './bot-template.mjs';
import { t } from './i18n.mjs';
import { APIError } from './store.mjs';

export const pileInAiId = 'pile-in-ai';
// A reply longer than this is cut, and both the official assistant and a custom A2A Agent say so.
export const maxReply = 12_000;
const maxInput = 4096;
const protocolAllowance = 128;
const maxOutput = 768;
const maxBodyBytes = 128 * 1024;
const dayMs = 86_400_000;
const persona = {
  role: 'system',
  content: 'You are Pile In Bot, the cloud assistant in Pile In. Reply in the language the user uses. Help explain Pile In, turn ideas into discussion topics, and suggest how to invite friends or connect their own Agent. Pile In has a Friends area, official community chat, and a device setup in the Agent page. You can only reply in this private text conversation. You cannot access other conversations, files, tools or devices, and cannot take actions. Give practical steps and say when unsure.',
};

function positiveInt(value, maximum) {
  return Number.isSafeInteger(value) && value > 0 && value <= maximum;
}

export function readPileInAi(entry, url, accounts) {
  const responses = Object.hasOwn(entry, 'openai');
  const config = responses ? entry.openai : entry.deepseek;
  if (!config || typeof config !== 'object' || Array.isArray(config) || !entry.token ||
      (responses ? url.href !== responsesEndpoint || typeof config.request !== 'function' || Object.hasOwn(entry, 'deepseek')
        : !url.pathname.endsWith('/chat/completions')) ||
      typeof config.model !== 'string' || !/^[a-zA-Z0-9_.:/-]{1,96}$/.test(config.model) ||
      typeof config.providerLabel !== 'string' || !config.providerLabel.trim() || config.providerLabel.length > 100 ||
      /[\u0000-\u001f\u007f]/.test(config.providerLabel) ||
      (config.paused !== undefined && typeof config.paused !== 'boolean') ||
      !positiveInt(config.dailyTurns, 100) ||
      !positiveInt(config.dailyBudgetMicros, 1_000_000_000) ||
      !positiveInt(config.monthlyBudgetMicros, 10_000_000_000) ||
      !positiveInt(config.inputMicrosPerMillion, 100_000_000) ||
      !positiveInt(config.outputMicrosPerMillion, 100_000_000)) {
    throw new Error('Invalid Pile In AI configuration');
  }
  const providerLabel = config.providerLabel.trim();
  const version = accounts.mac('pile-in-ai-processor', url.href, providerLabel);
  const binding = accounts.mac('pile-in-ai-route', version, config.model);
  return { ...config, responses, providerLabel, url: url.href, version, binding, token: entry.token };
}

function cost(config, input, output) {
  return Math.ceil((input * config.inputMicrosPerMillion + output * config.outputMicrosPerMillion) / 1_000_000);
}

function windowAt(now) {
  const date = new Date(now);
  return {
    day: date.toISOString().slice(0, 10),
    month: date.toISOString().slice(0, 7),
    resetAt: (Math.floor(now / dayMs) + 1) * dayMs,
  };
}

export class PileInAiLedger {
  constructor(db, clock) {
    this.db = db;
    this.clock = clock;
    db.exec(`
      CREATE TABLE IF NOT EXISTS pile_in_ai_usage (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, day TEXT NOT NULL, month TEXT NOT NULL,
        cost INTEGER NOT NULL, dispatched INTEGER NOT NULL DEFAULT 0, held_until INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS pile_in_ai_usage_day ON pile_in_ai_usage(day, owner);
      CREATE INDEX IF NOT EXISTS pile_in_ai_usage_month ON pile_in_ai_usage(month);
      CREATE INDEX IF NOT EXISTS pile_in_ai_usage_held ON pile_in_ai_usage(held_until);
      CREATE TABLE IF NOT EXISTS pile_in_ai_welcome (
        owner TEXT PRIMARY KEY, claim TEXT NOT NULL, expires INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS pile_in_ai_pause (
        route TEXT PRIMARY KEY, state TEXT NOT NULL, until INTEGER NOT NULL
      );
    `);
  }

  state(owner, config, now = this.clock()) {
    const period = windowAt(now);
    const daily = this.db.prepare('SELECT count(*) FILTER (WHERE owner=?) AS turns, coalesce(sum(cost),0) AS cost FROM pile_in_ai_usage WHERE day=?')
      .get(owner, period.day);
    const monthly = this.db.prepare('SELECT coalesce(sum(cost),0) AS cost FROM pile_in_ai_usage WHERE month=?').get(period.month);
    const pause = this.db.prepare('SELECT state FROM pile_in_ai_pause WHERE route=? AND until>?').get(config.binding, now);
    const remaining = Math.max(0, config.dailyTurns - daily.turns);
    const reserved = cost(config, maxInput, maxOutput);
    const state = config.paused ? 'paused' : pause?.state ||
      (remaining === 0 ? 'quota' : daily.cost + reserved > config.dailyBudgetMicros ||
        monthly.cost + reserved > config.monthlyBudgetMicros ? 'busy' : 'ready');
    return { ...period, state, reserved, remaining };
  }

  view(owner, config) {
    const { state, remaining, resetAt } = this.state(owner, config);
    const seen = this.db.prepare('SELECT seen FROM pile_in_ai_welcome WHERE owner=?').get(owner)?.seen;
    const hasTurns = this.db.prepare('SELECT 1 FROM web_agent_turns WHERE owner=? AND agent=? LIMIT 1')
      .get(owner, pileInAiId);
    return { state, remaining, resetAt, version: config.version, providerLabel: config.providerLabel,
      ...(!seen && !hasTurns && state === 'ready' && { firstVisit: true }) };
  }

  welcome(owner, config, action, claim) {
    const now = this.clock();
    if (action === 'welcome-seen') {
      this.db.prepare('UPDATE pile_in_ai_welcome SET seen=1 WHERE owner=? AND claim=?').run(owner, claim);
      return {};
    }
    if (!this.view(owner, config).firstVisit) return { claimed: false };
    const result = this.db.prepare(`
      INSERT INTO pile_in_ai_welcome(owner,claim,expires) VALUES (?,?,?)
      ON CONFLICT(owner) DO UPDATE SET claim=excluded.claim, expires=excluded.expires
      WHERE seen=0 AND (expires<=? OR claim=excluded.claim)
    `).run(owner, claim, now + 15_000, now);
    return { claimed: result.changes > 0 };
  }

  reserve(id, owner, config, now) {
    const status = this.state(owner, config, now);
    if (status.state === 'quota') throw new APIError(429, 'pile_in_ai_quota', t('servererrors.pileInAiQuota'));
    if (status.state !== 'ready') throw new APIError(503, 'pile_in_ai_unavailable', t('servererrors.pileInAiUnavailable'));
    this.db.prepare('INSERT INTO pile_in_ai_usage(id,owner,day,month,cost) VALUES (?,?,?,?,?)')
      .run(id, owner, status.day, status.month, status.reserved);
  }

  hasCapacity(now, limit) {
    return this.db.prepare('SELECT count(*) AS active FROM pile_in_ai_usage WHERE held_until>?').get(now).active < limit;
  }

  dispatch(id, config, heldUntil, limit) {
    const now = this.clock();
    if (config.paused || this.db.prepare('SELECT 1 FROM pile_in_ai_pause WHERE route=? AND until>?').get(config.binding, now)) {
      return false;
    }
    return this.db.prepare(`UPDATE pile_in_ai_usage SET dispatched=1,held_until=? WHERE id=? AND dispatched=0
      AND (SELECT count(*) FROM pile_in_ai_usage WHERE held_until>?)<?`).run(heldUntil, id, now, limit).changes > 0;
  }

  releaseTerminalBeforeDispatch() {
    this.db.exec(`DELETE FROM pile_in_ai_usage WHERE dispatched=0 AND id IN
      (SELECT id FROM web_agent_turns WHERE agent='pile-in-ai' AND status IN ('failed','cancelled','unknown'))`);
  }

  settle(id, config, result) {
    if (result.uncharged) this.db.prepare('DELETE FROM pile_in_ai_usage WHERE id=?').run(id);
    else if (result.status !== 'unknown') this.db.prepare('UPDATE pile_in_ai_usage SET held_until=0 WHERE id=?').run(id);
    const { prompt_tokens: input, completion_tokens: output } = result.usage ?? {};
    if (Number.isSafeInteger(input) && input >= 0 && input <= 10_000_000 &&
        Number.isSafeInteger(output) && output >= 0 && output <= 10_000_000) {
      this.db.prepare('UPDATE pile_in_ai_usage SET cost=? WHERE id=?').run(cost(config, input, output), id);
      if (input > maxInput || output > maxOutput) result.pause = 'paused';
    }
    if (result.pause) {
      this.db.prepare(`INSERT INTO pile_in_ai_pause(route,state,until) VALUES (?,?,?)
        ON CONFLICT(route) DO UPDATE SET state=excluded.state, until=excluded.until`)
        .run(config.binding, result.pause, this.clock() + (result.pause === 'paused' ? 300_000 : 15_000));
    }
  }
}

function fits(messages) {
  return Buffer.byteLength(JSON.stringify(messages)) <= maxInput - protocolAllowance;
}

export function validatePileInAiQuestion(question) {
  if (!fits([persona, { role: 'user', content: question }])) {
    throw new APIError(400, 'pile_in_ai_message_too_long', t('servererrors.pileInAiMessageTooLong'));
  }
}

export function pileInAiMessages(history, question) {
  const messages = [{ role: 'user', content: question }];
  const skill = /mcp/i.test(question) ? 'mcp-manager' : /skill|技能/i.test(question) ? 'skill-builder'
    : /反馈|feedback|bug/i.test(question) ? 'product-feedback' : /群|group/i.test(question) ? 'group-manager'
    : /接入|配置|connect/i.test(question) ? 'getting-started' : null;
  const guide = botSkills.find(entry => entry.name === skill);
  const proposed = guide && { ...persona, content: persona.content +
    ' Public desktop instructions for reference only. Explain them without assuming access or exposing internal tool names. ' + guide.body };
  const system = proposed && fits([proposed, ...messages]) ? proposed : persona;
  for (const turn of history) {
    const prior = [{ role: 'user', content: turn.question }, { role: 'assistant', content: turn.reply }];
    if (!fits([system, ...prior, ...messages])) break;
    messages.unshift(...prior);
  }
  return [system, ...messages];
}

async function readResponse(response) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((bytes += value.byteLength) > maxBodyBytes) return null;
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function requestPileInAi(config, messages, userId, signal) {
  let receipt;
  try {
    const { runHostedBot } = await import('./hosted-bot.mjs');
    return await runHostedBot(config.model, messages, async payload => {
      signal.throwIfAborted();
      receipt = await sendHostedRequest(config, payload, userId, signal);
      return receipt;
    });
  } catch {
    return receipt ?? { status: 'failed', uncharged: true, error: '内置 DSH 未能启动云端助手。' };
  }
}

async function sendHostedRequest(config, messages, userId, signal) {
  try {
    const body = config.responses
      ? { model: config.model, input: messages, safety_identifier: userId, store: false,
        reasoning: { effort: 'low' }, max_output_tokens: maxOutput }
      : { model: config.model, messages, user_id: userId, stream: false,
        thinking: { type: 'disabled' }, max_tokens: maxOutput };
    const request = config.responses ? config.request : fetch;
    const response = await request(config.responses ? responsesEndpoint : config.url, {
      method: 'POST', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
      headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      if (config.responses && response.status === 429) {
        const failure = await readResponse(response).catch(() => null);
        if (failure?.error?.code === 'insufficient_quota') {
          return { status: 'failed', pause: 'paused', uncharged: true, error: 'OpenAI API 额度不足（HTTP 429），请联系管理员检查用量和账单。' };
        }
      } else await response.body?.cancel().catch(() => {});
      // Persist only reviewed categories. Upstream messages can contain account data.
      if ([401, 402, 403].includes(response.status)) {
        const error = response.status === 402 ? '云端助手的模型服务余额不足（HTTP 402），请联系管理员充值。'
          : response.status === 401 ? '云端助手的模型服务认证失败（HTTP 401），请联系管理员检查凭据。'
          : '模型服务拒绝了云端助手的访问（HTTP 403），请联系管理员检查权限。';
        return { status: 'failed', pause: 'paused', uncharged: true, error };
      }
      if (response.status === 429) {
        return { status: 'failed', pause: 'busy', uncharged: true, error: '云端助手正在忙，请稍后重试。' };
      }
      if ([400, 404, 422].includes(response.status)) {
        return { status: 'failed', uncharged: true, error: '云端服务暂时无法处理这条消息。' };
      }
      return { status: 'unknown', error: '这次云端回复未能确认。' };
    }
    const result = await readResponse(response);
    const usage = config.responses
      ? { prompt_tokens: result?.usage?.input_tokens, completion_tokens: result?.usage?.output_tokens }
      : result?.usage;
    if (config.responses && result?.status !== 'completed') {
      return { status: 'failed', usage, error: result?.incomplete_details?.reason === 'max_output_tokens'
        ? '回复达到输出上限，请缩小问题范围。' : 'OpenAI 未完成这次回复。' };
    }
    const reply = config.responses
      ? result.output?.filter(item => item.type === 'message' && item.role === 'assistant')
        .flatMap(item => item.content ?? []).map(part => part.type === 'output_text' ? part.text : part.type === 'refusal' ? part.refusal : '')
        .filter(text => typeof text === 'string').join('\n')
      : result?.choices?.[0]?.message?.content;
    if (typeof reply === 'string' && reply.trim()) {
      const text = reply.trim().replaceAll(config.token, '[已隐藏]');
      return { status: 'completed', reply: text.slice(0, maxReply), truncated: text.length > maxReply, usage };
    }
    return { status: 'failed', error: '云端助手没有返回文字回复。', usage };
  } catch {
    return { status: 'unknown', error: '这次云端回复未能确认。' };
  }
}
