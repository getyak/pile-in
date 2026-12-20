import { publicWebURL } from './web-url.mjs';
import { APIError, digest } from './store.mjs';
import { validateArtifactInput } from './artifact-tools.mjs';

const text = { type: 'string', minLength: 1, maxLength: 4096 };
const schema = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
// Registry order is the automatic order. Each adapter owns the mapping from
// public tool arguments to the exact request that the owner will approve.
const routes = [
  { tool: 'web_search', provider: 'deepseek', available: ctx => ctx.deepseek,
    prepare: ({ query, count }) => ({ toolName: 'web_search', arguments: { query, count, need_content: false } }) },
  { tool: 'web_search', provider: 'exa', available: ctx => ctx.exa('web_search_exa'),
    prepare: ({ query, count }) => ({ toolName: 'web_search_exa', arguments: { query, objective: query, numResults: count } }) },
  { tool: 'web_fetch', provider: 'local', available: ctx => ctx.local,
    prepare: ({ url, offset }) => ({ toolName: 'web_fetch', arguments: { url, offset: offset ?? 0 } }) },
  { tool: 'web_fetch', provider: 'exa', available: ctx => ctx.exa('web_fetch_exa'),
    prepare: ({ url, offset }) => ({ toolName: 'web_fetch_exa', arguments: { urls: [url], ...(offset !== undefined && { offset }) } }) },
];
const providers = tool => routes.filter(r => r.tool === tool).map(r => r.provider);
export const webChoices = { search: ['auto', ...providers('web_search'), 'off'], fetch: ['auto', ...providers('web_fetch'), 'off'] };
export const webSettings = store => store.get('web_settings', 'web') ?? {
  id: 'web', version: 0, search: 'auto', fetch: 'auto', sourceId: null, searchRevision: 0, fetchRevision: 0,
};
export const webRevision = (settings, name) => name.startsWith('web_search') ? settings.searchRevision : settings.fetchRevision;

export function webCatalog(settings, context) {
  return WEB_TOOLS.flatMap(tool => {
    const selection = tool.name === 'web_search' ? settings.search : settings.fetch;
    const available = routes.filter(r => r.tool === tool.name && (selection === 'auto' || r.provider === selection) && r.available(context));
    if (!available.length) return [];
    const descriptor = structuredClone(tool);
    descriptor.inputSchema.properties.provider.enum = available.map(r => r.provider);
    descriptor.description += ' Default provider: ' + available[0].provider + '. Only use listed providers.';
    return [descriptor];
  });
}

export const WEB_TOOLS = [
  { name: 'web_search', description: 'Search public sources. Subject to the owner’s web permissions. Send only public search terms, never private context.',
    inputSchema: schema({ query: text, provider: { type: 'string', enum: providers('web_search') }, numResults: { type: 'integer', minimum: 1, maximum: 10 } }, ['query']) },
  { name: 'web_fetch', description: 'Read a public web page. Subject to the owner’s web permissions. Use a public URL without credentials or access tokens. For long pages continue at the returned offset.',
    inputSchema: schema({ url: text, provider: { type: 'string', enum: providers('web_fetch') }, offset: { type: 'integer', minimum: 0 } }, ['url']) },
];
export const isWebTool = name => WEB_TOOLS.some(tool => tool.name === name);

export const isOfficialDeepSeek = profile => profile?.provider === 'deepseek' &&
  profile.url === 'https://api.deepseek.com/v1' && Boolean(profile.verifiedAt && profile.credentialRef);

export function deepseekProfile(store, run, settings = webSettings(store)) {
  // Only a deliberate workspace selection can be used by a different Agent.
  const id = settings.sourceId || (run.localAgentId === 'dsh' && run.contactSnapshot?.modelProfileId);
  const profile = settings.keyProfile ?? (id && store.get('dsh_profile', id));
  return isOfficialDeepSeek(profile) ? profile : null;
}

export function webTarget(store, run, action) {
  if (action.toolName === 'web_fetch') {
    return { id: 'web_local', type: 'web', name: '本机网页读取', url: action.arguments.url };
  }
  const profile = deepseekProfile(store, run);
  if (action.toolName !== 'web_search' || !profile) throw new APIError(403, 'web_search_unavailable', 'Choose a DeepSeek connection under Web settings.');
  return { id: 'web_deepseek', type: 'web', name: 'DeepSeek Search', url: 'https://api.deepseek.com/v1/tools/search',
    profileId: profile.id, credentialVersion: digest(profile.credentialRef) };
}

export function webAction(name, args, provider = 'exa') {
  const tool = WEB_TOOLS.find(item => item.name === name);
  if (!tool) throw new APIError(403, 'tool_unavailable', 'Unknown web tool.');
  validateArtifactInput(tool.inputSchema, args);
  const adapter = routes.find(r => r.tool === name && r.provider === provider);
  if (!adapter) throw new APIError(403, 'tool_unavailable', 'Unknown web provider.');
  if (name === 'web_search') {
    const query = args.query.trim();
    if (!query || args.numResults > 10) throw new APIError(400, 'invalid_tool_input', 'Provide a public query and 1–10 results.');
    return adapter.prepare({ query, count: args.numResults ?? 5 });
  }
  const url = publicWebURL(args.url);
  if (!url || !Number.isSafeInteger(args.offset ?? 0)) {
    throw new APIError(400, 'invalid_web_url', 'Use a public HTTP(S) page without credentials, private hosts or signed parameters.');
  }
  return adapter.prepare({ url: url.href, offset: args.offset });
}
