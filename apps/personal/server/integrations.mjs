import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { publicAgentInfo } from './agent-info.mjs';
import { advertisesTormieNoteActions, readA2AJSON, selectA2AInterface } from './a2a-transport.mjs';
import { APIError } from './store.mjs';
import { validateGroupAvatar } from './group-avatar.mjs';
import { t } from './i18n.mjs';
import { isLoopbackHost } from './loopback.mjs';

// The renderer only submits a preset ID. Endpoints stay pinned even when
// upstream Registry listings change.
function preset(id, name, category, auth, url, website, account = id, registry) {
  return Object.freeze({
    id, name, category, type: 'mcp', auth, url, website, ...(registry && { registry }),
    get description() { return t(`serverconnect.preset.${id}Description`); },
    get account() { return t(`serverconnect.preset.${account}Account`); },
  });
}

const workspaceSetup = 'https://developers.google.com/workspace/guides/configure-mcp-servers/';
export const TOOL_PRESETS = Object.freeze([
  preset('notion', 'Notion', 'work', 'oauth', 'https://mcp.notion.com/mcp', 'https://developers.notion.com/guides/mcp/get-started-with-mcp'),
  preset('linear', 'Linear', 'work', 'oauth', 'https://mcp.linear.app/mcp', 'https://linear.app/docs/mcp'),
  preset('exa', 'Exa 搜索', 'research', 'none', 'https://mcp.exa.ai/mcp', 'https://exa.ai/mcp'),
  preset('github', 'GitHub', 'development', 'token', 'https://api.githubcopilot.com/mcp/', 'https://github.com/github/github-mcp-server'),
  preset('miro', 'Miro', 'design', 'oauth', 'https://mcp.miro.com/', 'https://developers.miro.com/docs/connecting-to-miro-mcp', 'browser'),
  preset('todoist', 'Todoist', 'work', 'oauth', 'https://ai.todoist.net/mcp', 'https://developer.todoist.com/', 'browser'),
  preset('deepwiki', 'DeepWiki', 'development', 'none', 'https://mcp.deepwiki.com/mcp', 'https://docs.devin.ai/work-with-devin/deepwiki-mcp'),
  preset('gitlab', 'GitLab', 'development', 'oauth', 'https://gitlab.com/api/v4/mcp', 'https://docs.gitlab.com/user/model_context_protocol/mcp_server/'),
  preset('sentry', 'Sentry', 'development', 'oauth', 'https://mcp.sentry.dev/mcp', 'https://docs.sentry.io/product/sentry-mcp/'),
  preset('supabase', 'Supabase', 'cloud', 'oauth', 'https://mcp.supabase.com/mcp', 'https://supabase.com/docs/guides/ai-tools/mcp'),
  preset('openai-docs', 'OpenAI Docs', 'research', 'none', 'https://developers.openai.com/mcp', 'https://developers.openai.com/learn/docs-mcp', 'deepwiki'),
  preset('ms-learn', 'Microsoft Learn', 'research', 'none', 'https://learn.microsoft.com/api/mcp', 'https://learn.microsoft.com/en-us/training/support/mcp', 'deepwiki'),
  preset('clickup', 'ClickUp', 'work', 'oauth', 'https://mcp.clickup.com/mcp', 'https://help.clickup.com/hc/en-us/articles/33335772678423-What-is-ClickUp-MCP', 'browser'),
  preset('tavily', 'Tavily', 'research', 'oauth', 'https://mcp.tavily.com/mcp', 'https://docs.tavily.com/', 'browser'),
  preset('heroku', 'Heroku', 'cloud', 'oauth', 'https://mcp.heroku.com/mcp', 'https://devcenter.heroku.com/', 'browser'),
  preset('gmail', 'Gmail', 'mail', 'token', 'https://gmailmcp.googleapis.com/mcp/v1self', workspaceSetup, 'google'),
  preset('gcalendar', 'Google Calendar', 'mail', 'token', 'https://calendarmcp.googleapis.com/mcp/v1self', workspaceSetup, 'google'),
  preset('gdrive', 'Google Drive', 'work', 'token', 'https://drivemcp.googleapis.com/mcp/v1self', workspaceSetup, 'google'),
  preset('gdocs', 'Google Docs', 'work', 'token', 'https://docsmcp.googleapis.com/mcp/v1self', workspaceSetup, 'google'),
  preset('gsheets', 'Google Sheets', 'work', 'token', 'https://sheetsmcp.googleapis.com/mcp/v1self', workspaceSetup, 'google'),
  preset('gtasks', 'Google Tasks', 'work', 'token', 'https://tasksmcp.googleapis.com/mcp/v1self', workspaceSetup, 'google'),
  preset('slack', 'Slack', 'mail', 'token', 'https://mcp.slack.com/mcp', 'https://docs.slack.dev/ai/slack-mcp-server/', 'slack'),
  // Reviewed Registry snapshot. Recheck with node dev/mcp-registry.mjs.
  preset('context7', 'Context7', 'development', 'none', 'https://mcp.context7.com/mcp', 'https://registry.modelcontextprotocol.io/?q=io.github.upstash/context7', 'deepwiki', { name: 'io.github.upstash/context7', version: '4.9.9' }),
  preset('huggingface', 'Hugging Face', 'research', 'none', 'https://huggingface.co/mcp', 'https://registry.modelcontextprotocol.io/?q=co.huggingface/hf-mcp-server', 'deepwiki', { name: 'co.huggingface/hf-mcp-server', version: '0.2.33' }),
  preset('cf-docs', 'Cloudflare Docs', 'research', 'none', 'https://docs.mcp.cloudflare.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.cloudflare.mcp/mcp', 'deepwiki', { name: 'com.cloudflare.mcp/mcp', version: '1.0.0' }),
  preset('atlassian', 'Atlassian', 'work', 'oauth', 'https://mcp.atlassian.com/v2/mcp', 'https://registry.modelcontextprotocol.io/?q=com.atlassian/atlassian-mcp-server', 'browser', { name: 'com.atlassian/atlassian-mcp-server', version: '2.0.0' }),
  preset('airtable', 'Airtable', 'work', 'oauth', 'https://mcp.airtable.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.airtable/mcp', 'browser', { name: 'com.airtable/mcp', version: '0.1.0' }),
  preset('monday', 'monday.com', 'work', 'oauth', 'https://mcp.monday.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.monday/monday.com', 'browser', { name: 'com.monday/monday.com', version: '0.0.1' }),
  preset('zapier', 'Zapier', 'work', 'oauth', 'https://mcp.zapier.com/api/v1/connect', 'https://registry.modelcontextprotocol.io/?q=com.zapier/mcp', 'browser', { name: 'com.zapier/mcp', version: '1.0.2' }),
  preset('resend', 'Resend', 'mail', 'oauth', 'https://mcp.resend.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.resend/mcp', 'browser', { name: 'com.resend/mcp', version: '1.2.4' }),
  preset('postman', 'Postman', 'development', 'oauth', 'https://mcp.postman.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.postman/postman-mcp-server', 'browser', { name: 'com.postman/postman-mcp-server', version: '2.15.0' }),
  preset('stripe', 'Stripe', 'cloud', 'oauth', 'https://mcp.stripe.com/', 'https://registry.modelcontextprotocol.io/?q=com.stripe/mcp', 'browser', { name: 'com.stripe/mcp', version: '0.2.4' }),
  preset('neon', 'Neon', 'cloud', 'oauth', 'https://mcp.neon.tech/mcp', 'https://registry.modelcontextprotocol.io/?q=com.neon/mcp', 'browser', { name: 'com.neon/mcp', version: '2.0.0' }),
  preset('amplitude', 'Amplitude', 'cloud', 'oauth', 'https://mcp.amplitude.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.amplitude/mcp-server', 'browser', { name: 'com.amplitude/mcp-server', version: '1.0.0' }),
  preset('posthog', 'PostHog', 'cloud', 'oauth', 'https://mcp.posthog.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.posthog/mcp', 'browser', { name: 'com.posthog/mcp', version: '1.0.0' }),
  preset('cf-observe', 'Cloudflare Observability', 'cloud', 'oauth', 'https://observability.mcp.cloudflare.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.cloudflare.mcp/mcp', 'browser', { name: 'com.cloudflare.mcp/mcp', version: '1.0.0' }),
  preset('cloudinary', 'Cloudinary', 'design', 'oauth', 'https://asset-management.mcp.cloudinary.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.cloudinary/asset-management-mcp', 'browser', { name: 'com.cloudinary/asset-management-mcp', version: '0.11.13' }),
  preset('wix', 'Wix', 'design', 'oauth', 'https://mcp.wix.com/mcp', 'https://registry.modelcontextprotocol.io/?q=com.wix/mcp', 'browser', { name: 'com.wix/mcp', version: '1.0.2' }),
]);

export function integrationURL(value) {
  let url;
  try { url = new URL(value); } catch { throw new APIError(400, 'invalid_connection_url', t('serverconnect.integration.urlRequired')); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new APIError(400, 'invalid_connection_url', t('serverconnect.integration.urlPlain'));
  }
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    throw new APIError(400, 'invalid_connection_url', t('serverconnect.integration.urlHttps'));
  }
  return url.href;
}

function cardText(value, limit, token) {
  if (typeof value !== 'string') return '';
  const safe = token ? value.replaceAll(token, '[REDACTED]') : value;
  return safe.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit);
}

function previewSkills(values, token) {
  return (Array.isArray(values) ? values : []).slice(0, 12).flatMap(skill => {
    const name = cardText(skill?.name, 100, token);
    if (!name) return [];
    const description = cardText(skill.description, 400, token);
    return [{ name, ...(description && { description }) }];
  });
}

const paymentExtensions = new Set([
  'https://github.com/google-a2a/a2a-x402/v0.1',
  'https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2',
]);

function declaresPayment(extension) {
  if (paymentExtensions.has(extension?.uri)) return true;
  if (extension?.uri !== 'https://a2a-registry.org/extensions/registry/v1') return false;
  const payment = extension.params?.payment;
  return Boolean(payment && payment.model !== 'free' && (['paid', 'freemium'].includes(payment.model) ||
    (Array.isArray(payment.protocols) && payment.protocols.some(protocol => typeof protocol === 'string' && protocol.trim()))));
}

const objectMap = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const declaredSchemes = card => card?.securitySchemes ?? card?.security_schemes;
const unsupportedCardAuth = () => new APIError(400, 'unsupported_a2a_auth', t('serverconnect.integration.authUnsupported'));

function isBearerScheme(definition) {
  const scheme = definition?.httpAuthSecurityScheme ?? definition?.http_auth_security_scheme;
  const value = scheme?.scheme ?? (definition?.type === 'http' ? definition.scheme : undefined);
  return typeof value === 'string' && value.toLowerCase() === 'bearer';
}

function requiresCardBearer(card, fallbackSchemes) {
  const requirements = card?.securityRequirements ?? card?.security_requirements ?? card?.security;
  if (requirements === undefined) return false;
  if (!Array.isArray(requirements)) throw unsupportedCardAuth();
  if (!requirements.length) return false;

  const schemes = declaredSchemes(card) ?? fallbackSchemes;
  let supportsBearer = false;
  for (const alternative of requirements) {
    if (!objectMap(alternative)) continue;
    const required = Object.hasOwn(alternative, 'schemes') ? alternative.schemes : alternative;
    if (!objectMap(required)) continue;
    const names = Object.keys(required);
    if (!names.length) return false;
    // One request can carry one HTTP Authorization value. The other
    // declared alternatives may require a separate or additional credential.
    if (names.length === 1 && objectMap(schemes) && Object.hasOwn(schemes, names[0]) && isBearerScheme(schemes[names[0]])) {
      supportsBearer = true;
    }
  }
  if (!supportsBearer) throw unsupportedCardAuth();
  return true;
}

function cardBoundary(card, fallbackSchemes) {
  return {
    requiresAuth: requiresCardBearer(card, fallbackSchemes),
    paymentDeclared: ['paid', 'freemium'].includes(card?.metadata?.registryPaymentModel) ||
      (Array.isArray(card?.capabilities?.extensions) && card.capabilities.extensions.some(declaresPayment)),
  };
}

function authRequired() {
  return new APIError(401, 'integration_auth_required', t('serverconnect.integration.authRequired'));
}

function discoveryChallenge(status, token) {
  if ([401, 403].includes(status)) {
    return token ? new APIError(401, 'integration_auth_rejected', t('serverconnect.integration.authRejected')) : authRequired();
  }
  if (status === 402) return new APIError(402, 'integration_payment_required', t('serverconnect.integration.paymentRequired'));
}

function cardProfile(card, token) {
  const name = cardText(card?.name, 100, token);
  if (!name) return null;
  const description = cardText(card.description, 800, token);
  const skills = (Array.isArray(card.skills) ? card.skills : []).slice(0, 12).flatMap(skill => {
    const name = cardText(skill?.name, 100, token);
    if (!name) return [];
    const description = cardText(skill.description, 400, token);
    const examples = (Array.isArray(skill.examples) ? skill.examples : []).slice(0, 4)
      .map(value => cardText(value, 240, token)).filter(Boolean);
    return [{ name, description, examples }];
  });
  return { name, description, skills };
}

function assertNoRoutingCredential(token, ...values) {
  if (!token) return;
  for (const value of values) {
    let decoded = value;
    try { decoded = decodeURIComponent(value); } catch { /* Check the raw value below. */ }
    if (value.includes(token) || decoded.includes(token)) {
      throw new APIError(400, 'invalid_connection_url', t('serverconnect.integration.credentialInUrl'));
    }
  }
}

async function extendedCard(endpoint, a2aTransport, request, token, preview) {
  const tenant = a2aTransport.tenant ? '/' + encodeURIComponent(a2aTransport.tenant) : '';
  let challenge;
  try {
    const response = await request(endpoint.href.replace(/\/+$/, '') + tenant + '/extendedAgentCard', 'application/json');
    if (response.ok) return await readA2AJSON(response, 128_000);
    if (preview) challenge = discoveryChallenge(response.status, token);
    await response.body?.cancel();
  } catch { /* Keep the connection usable from its public card. */ }
  if (challenge) throw challenge;
  return null;
}

async function cardAvatar(value, endpoint, token, request) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
  try {
    const icon = new URL(value, endpoint);
    if (icon.origin !== endpoint.origin) return null;
    const url = integrationURL(icon.href);
    assertNoRoutingCredential(token, url);
    const response = await request(url, 'image/png');
    if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/png' || !response.body) {
      await response.body?.cancel();
      return null;
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 96 * 1024) return null;
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (bytes.includes(Buffer.from(token))) return null;
    return validateGroupAvatar({ kind: 'image', dataUrl: 'data:image/png;base64,' + bytes.toString('base64') }).dataUrl;
  } catch { return null; }
}

/** Agent cards are metadata, never identity proof or permission to cross origins. */
export async function inspectAgentCard(value, { token, fetch: fetcher = fetch, timeoutMs = 1800, signal, preview = false, verifyRoute } = {}) {
  const input = new URL(integrationURL(value));
  assertNoRoutingCredential(token, input.href);
  if (/\/(mcp|sse)\/?$/.test(input.pathname)) return null;
  const explicitCard = input.pathname.endsWith('.json');
  const paths = explicitCard ? [input.href] : [
    new URL('/.well-known/agent-card.json', input).href,
    new URL('/.well-known/agent.json', input).href,
  ];
  const request = (url, accept) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    return fetcher(url, { redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: { Accept: accept, 'A2A-Version': '1.0', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  };
  let challenge;
  for (const path of paths) {
    let card;
    try {
      const response = await request(path, 'application/json');
      if (!response.ok) {
        if (preview) challenge ??= discoveryChallenge(response.status, token);
        await response.body?.cancel().catch(() => {});
        continue;
      }
      card = await readA2AJSON(response, 128_000);
    } catch { continue; }
    const publicProfile = cardProfile(card, token);
    if (!publicProfile || (typeof card.url !== 'string' && !Array.isArray(card.supportedInterfaces))) {
      if (preview && (explicitCard || Array.isArray(card?.supportedInterfaces) || typeof card?.protocolVersion === 'string')) {
        throw new APIError(400, 'invalid_agent_card', t('serverconnect.integration.cardIncomplete'));
      }
      continue;
    }
    const { url, ...a2aTransport } = selectA2AInterface(card);
    let endpoint;
    try { endpoint = new URL(url, input); }
    catch { throw new APIError(400, 'invalid_connection_url', t('serverconnect.integration.cardAddressInvalid')); }
    if (endpoint.origin !== input.origin) throw new APIError(400, 'cross_origin_agent_card', t('serverconnect.integration.cardCrossOrigin'));
    assertNoRoutingCredential(token, endpoint.href, a2aTransport.tenant);
    const safeEndpoint = integrationURL(endpoint.href);
    verifyRoute?.(safeEndpoint, a2aTransport);
    const publicBoundary = preview && cardBoundary(card);
    const checkedAt = new Date().toISOString();
    const useExtended = token && a2aTransport.capabilities.extendedAgentCard
      && a2aTransport.protocolBinding === 'HTTP+JSON' && a2aTransport.protocolVersion === '1.0';
    const extended = useExtended ? await extendedCard(endpoint, a2aTransport, request, token, preview) : null;
    const authorizedProfile = cardProfile(extended, token);
    const a2aCard = authorizedProfile || publicProfile;
    if (authorizedProfile && advertisesTormieNoteActions(endpoint, extended)) a2aCard.noteActions = true;
    const extendedExtensions = extended?.capabilities?.extensions;
    if (preview && authorizedProfile && Array.isArray(extendedExtensions) && extendedExtensions.some(item => item?.required === true)) {
      throw new APIError(400, 'unsupported_a2a_extension', t('serverconnect.a2a.extensionUnsupported'));
    }
    const extendedBoundary = preview && cardBoundary(extended, declaredSchemes(card));
    const loadAvatar = authorizedProfile ? () => cardAvatar(extended.iconUrl, endpoint, token, request) : null;
    const avatarDataUrl = !preview && loadAvatar ? await loadAvatar() : null;
    return { type: 'a2a', name: a2aCard.name, url: safeEndpoint, a2aTransport, a2aCard, avatarDataUrl,
      ...(preview && { requiresAuth: publicBoundary.requiresAuth || extendedBoundary.requiresAuth,
        paymentDeclared: publicBoundary.paymentDeclared || extendedBoundary.paymentDeclared,
        ...(verifyRoute && loadAvatar && { loadAvatar }) }),
      agentInfo: publicAgentInfo(authorizedProfile && extended.agentInfo || card.agentInfo, { checkedAt }),
      discovery: { kind: 'agent_card', checkedAt, identityVerified: false, extendedUnavailable: Boolean(useExtended && !authorizedProfile) } };
  }
  if (challenge) throw challenge;
  return null;
}

export const previewChanged = () => new APIError(409, 'integration_preview_changed', t('serverconnect.integration.previewChanged'));

export function connectionPreview({ fetch: fetcher, inspectMCP }) {
  const secret = randomBytes(32);
  const sign = (...values) => createHmac('sha256', secret).update(JSON.stringify(values)).digest('base64url');
  const matches = (left, right) => timingSafeEqual(Buffer.from(left), Buffer.from(right));
  const routing = (url, transport) => transport ? [url, transport.protocolBinding, transport.protocolVersion, transport.tenant] : [url];
  const binding = info => [info.requiresAuth, info.paymentDeclared, info.session?.protocolVersion ?? null];
  const input = (url, token) => {
    const normalized = integrationURL(url);
    if (normalized.length > 2048) throw new APIError(400, 'invalid_connection_url', t('serverconnect.integration.urlTooLong'));
    assertNoRoutingCredential(token, normalized);
    return normalized;
  };
  const discover = async (url, token, type, verifyRoute) => {
    const signal = AbortSignal.timeout(12_000);
    if (type !== 'mcp') {
      const card = await inspectAgentCard(url, { token, fetch: fetcher, signal, preview: true, verifyRoute });
      if (card) return { ...card, skills: previewSkills(card.a2aCard.skills, token) };
      if (type === 'a2a') {
        if (verifyRoute) throw previewChanged();
        throw new APIError(400, 'agent_card_unavailable', t('serverconnect.integration.cardUnavailableA2A'));
      }
      if (new URL(url).pathname.endsWith('.json')) {
        throw new APIError(400, 'agent_card_unavailable', t('serverconnect.integration.cardUnavailable'));
      }
    }
    let inspected;
    try { inspected = await inspectMCP(url, token, signal); }
    catch (error) {
      if (signal.aborted) throw new APIError(502, 'remote_timeout', t('serverconnect.integration.previewTimeout'));
      const challenge = discoveryChallenge(error.upstreamStatus, token);
      // Only an MCP service can be authorized in a browser, so only its
      // message offers that second way in.
      if (challenge?.code === 'integration_auth_required') {
        throw new APIError(401, 'integration_auth_required', t('serverconnect.integration.browserAuthorization'), undefined, 'browser_authorization');
      }
      throw challenge ?? error;
    }
    const host = new URL(url).hostname;
    return { type: 'mcp', url, name: cardText(inspected.name, 100, token) || (host === 'localhost' ? t('serverconnect.integration.localTools') : t('serverconnect.integration.hostTools', { host })).slice(0, 100),
      skills: previewSkills(inspected.tools, token), requiresAuth: Boolean(token), paymentDeclared: false, session: inspected.session };
  };
  return {
    async inspect(value, token, expectedType) {
      const url = input(value, token), info = await discover(url, token, expectedType);
      const expires = Date.now() + 5 * 60_000;
      const scope = [info.type, expires, url, token];
      const previewKey = [info.type, expires, sign('input', ...scope), sign('routing', ...scope, routing(info.url, info.a2aTransport)),
        sign('binding', ...scope, binding(info))].join('.');
      return { info, previewKey };
    },
    async verify(value, token, key) {
      const url = input(value, token);
      const parts = typeof key === 'string' && /^(a2a|mcp)\.(\d{13})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(key);
      if (!parts) throw previewChanged();
      const [, type, expiry, inputProof, routingProof, bindingProof] = parts;
      const expires = Number(expiry), scope = [type, expires, url, token];
      if (expires <= Date.now() || !matches(inputProof, sign('input', ...scope))) throw previewChanged();
      const verifyRoute = (resolved, transport) => {
        if (!matches(routingProof, sign('routing', ...scope, routing(resolved, transport)))) throw previewChanged();
      };
      if (type === 'mcp') verifyRoute(url);
      const info = await discover(url, token, type, verifyRoute);
      if (!matches(bindingProof, sign('binding', ...scope, binding(info)))) throw previewChanged();
      if (!token && info.requiresAuth) throw authRequired();
      if (info.loadAvatar) info.avatarDataUrl = await info.loadAvatar();
      return { url, info };
    },
  };
}

export function presetConnection(id, presets = TOOL_PRESETS) {
  const item = presets.find(preset => preset.id === id);
  if (!item) throw new APIError(400, 'unknown_integration', t('serverconnect.preset.unavailable'));
  return { name: item.name, type: item.type, url: integrationURL(item.url), presetId: item.id, auth: item.auth || 'none' };
}
