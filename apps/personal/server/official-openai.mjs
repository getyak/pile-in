import { createRequire } from 'node:module';

// Keep the existing service secret in one place. No user, CLI or workspace credentials.
export const officialModel = 'gpt-6.2-sol';
export const responsesEndpoint = 'https://api.openai.com/v1/responses';

export function officialOpenAIFromEnv(env) {
  const key = env.PILE_IN_FEEDBACK_OPENAI_KEY;
  if (!key?.trim()) throw new Error('Missing Pile In OpenAI credential');
  const proxy = env.PILE_IN_FEEDBACK_PROXY;
  if (proxy && !/^http:\/\/127\.0\.0\.1:\d+$/.test(proxy)) throw new Error('Invalid feedback proxy');
  const dispatcher = proxy && new (createRequire(import.meta.url)('undici').ProxyAgent)(proxy);
  const request = dispatcher ? (url, options) => fetch(url, { ...options, dispatcher }) : fetch;
  return { key, request };
}
