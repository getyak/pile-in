import { isIP } from 'node:net';
import { APIError } from './store.mjs';
import { validateArtifactInput } from './artifact-tools.mjs';

const text = { type: 'string', minLength: 1, maxLength: 4096 };
const schema = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
export const WEB_TOOLS = [
  { name: 'web_search', description: 'Search the public web via Exa for current facts and source URLs. Requires owner approval. Send only public search terms, never private context.',
    inputSchema: schema({ query: text, numResults: { type: 'integer', minimum: 1, maximum: 10 } }, ['query']) },
  { name: 'web_fetch', description: 'Read a public web page as Markdown via Exa. Requires owner approval. Use a public URL without credentials or access tokens. For long pages continue at the returned offset.',
    inputSchema: schema({ url: text, offset: { type: 'integer', minimum: 0 } }, ['url']) },
];
export const isWebTool = name => WEB_TOOLS.some(tool => tool.name === name);

export function webAction(name, args) {
  const tool = WEB_TOOLS.find(item => item.name === name);
  if (!tool) throw new APIError(403, 'tool_unavailable', 'Unknown web tool.');
  validateArtifactInput(tool.inputSchema, args);
  if (name === 'web_search') {
    const query = args.query.trim();
    if (!query || args.numResults > 10) throw new APIError(400, 'invalid_tool_input', 'Provide a public query and 1–10 results.');
    return { toolName: 'web_search_exa', arguments: { query, objective: query, numResults: args.numResults ?? 5 } };
  }
  // Exa retrieves the page. The host never connects to a model-supplied address.
  const url = URL.parse(args.url);
  const host = url?.hostname.replace(/\.$/, '');
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      !host.includes('.') || isIP(host) || /\.(localhost|local|internal|lan|home|arpa)$/.test(host) ||
      [...url.searchParams.keys()].some(key => /token|secret|password|signature|^sig$|api[_-]?key|^key$|credential|^auth$|^code$/i.test(key)) ||
      !Number.isSafeInteger(args.offset ?? 0)) {
    throw new APIError(400, 'invalid_web_url', 'Use a public HTTP(S) page without credentials, private hosts or signed parameters.');
  }
  url.hash = '';
  return { toolName: 'web_fetch_exa', arguments: { urls: [url.href], ...(args.offset !== undefined && { offset: args.offset }) } };
}
