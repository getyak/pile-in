import { isLoopbackHost } from '../../../../personal/src/loopback.mjs';

export function personalEntryAllowed(input: { hasBridge: boolean; protocol: string; hostname: string }) {
  return input.hasBridge || input.protocol === 'http:' && isLoopbackHost(input.hostname);
}
