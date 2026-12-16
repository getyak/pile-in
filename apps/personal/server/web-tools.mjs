import { isIP } from 'node:net';
import { APIError, digest } from './store.mjs';
import { validateArtifactInput } from './artifact-tools.mjs';

const text = { type: 'string', minLength: 1, maxLength: 4096 };
const schema = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
export const WEB_TOOLS = [
  { name: 'web_search', description: 'Search public sources. Requires owner approval. Send only public search terms, never private context.',
    inputSchema: schema({ query: text, provider: { type: 'string', enum: ['deepseek', 'exa'] }, numResults: { type: 'integer', minimum: 1, maximum: 10 } }, ['query']) },
  { name: 'web_fetch', description: 'Read a public web page. Requires owner approval. Use a public URL without credentials or access tokens. For long pages continue at the returned offset.',
    inputSchema: schema({ url: text, provider: { type: 'string', enum: ['local', 'exa'] }, offset: { type: 'integer', minimum: 0 } }, ['url']) },
];
export const isWebTool = name => WEB_TOOLS.some(tool => tool.name === name);

export function deepseekProfile(store, run) {
  if (run.localAgentId !== 'dsh' || !run.contactSnapshot?.modelProfileId) return null;
  const profile = store.get('dsh_profile', run.contactSnapshot.modelProfileId);
  return profile?.provider === 'deepseek' && profile.url === 'https://api.deepseek.com/v1' &&
    profile.verifiedAt && profile.credentialRef ? profile : null;
}

export function webTarget(store, run, action) {
  if (action.toolName === 'web_fetch') {
    return { id: 'web_local', type: 'web', name: '本机网页读取', url: action.arguments.url };
  }
  const profile = deepseekProfile(store, run);
  if (action.toolName !== 'web_search' || !profile) throw new APIError(403, 'web_search_unavailable', 'DeepSeek Search requires this Agent’s own verified DeepSeek profile.');
  return { id: 'web_deepseek', type: 'web', name: 'DeepSeek Search', url: 'https://api.deepseek.com/v1/tools/search',
    profileId: profile.id, credentialVersion: digest(profile.credentialRef) };
}

export function webAction(name, args, provider = 'exa') {
  const tool = WEB_TOOLS.find(item => item.name === name);
  if (!tool) throw new APIError(403, 'tool_unavailable', 'Unknown web tool.');
  validateArtifactInput(tool.inputSchema, args);
  if (name === 'web_search') {
    const query = args.query.trim();
    if (!query || args.numResults > 10) throw new APIError(400, 'invalid_tool_input', 'Provide a public query and 1–10 results.');
    if (provider === 'deepseek') return { toolName: name, arguments: { query, count: args.numResults ?? 5, need_content: false } };
    return { toolName: 'web_search_exa', arguments: { query, objective: query, numResults: args.numResults ?? 5 } };
  }
  const url = URL.parse(args.url);
  const host = url?.hostname.replace(/\.$/, '');
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      !host.includes('.') || isIP(host) || /\.(localhost|local|internal|lan|home|arpa)$/.test(host) ||
      [...url.searchParams.keys()].some(key => /token|secret|password|signature|^sig$|api[_-]?key|^key$|credential|^auth$|^code$/i.test(key)) ||
      !Number.isSafeInteger(args.offset ?? 0)) {
    throw new APIError(400, 'invalid_web_url', 'Use a public HTTP(S) page without credentials, private hosts or signed parameters.');
  }
  url.hash = '';
  if (provider === 'local') return { toolName: name, arguments: { url: url.href, offset: args.offset ?? 0 } };
  return { toolName: 'web_fetch_exa', arguments: { urls: [url.href], ...(args.offset !== undefined && { offset: args.offset }) } };
}
