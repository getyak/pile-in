import { isIP } from 'node:net';

// Use the same address policy for approval, dispatch and every redirect.
export function publicWebURL(address) {
  const url = URL.parse(address);
  const host = url?.hostname.replace(/\.$/, '');
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      !host.includes('.') || isIP(host) || /\.(localhost|local|internal|lan|home|arpa)$/.test(host) ||
      [...url.searchParams.keys()].some(key => /token|secret|password|signature|^sig$|api[_-]?key|^key$|credential|^auth$|^code$/i.test(key))) return null;
  url.hash = '';
  return url;
}
