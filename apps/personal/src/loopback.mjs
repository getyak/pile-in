/** Hostnames accepted for plain-HTTP local endpoints in the renderer. */
export const LOOPBACK_HOSTNAMES = Object.freeze(['localhost', '127.0.0.1', '[::1]']);
const loopbackHostnames = new Set(LOOPBACK_HOSTNAMES);

export function isLoopbackHost(hostname) {
  return typeof hostname === 'string' && loopbackHostnames.has(hostname);
}

/** True when the value parses as an http(s) URL whose hostname is loopback. */
export function isLoopbackHttpUrl(value) {
  if (typeof value !== 'string') return false;
  let url;
  try { url = new URL(value.trim()); } catch { return false; }
  return !url.username && !url.password && (url.protocol === 'http:' || url.protocol === 'https:') && isLoopbackHost(url.hostname);
}
