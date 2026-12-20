/** Hostnames accepted for plain-HTTP local endpoints in the renderer. */
export const LOOPBACK_HOSTNAMES = Object.freeze(['localhost', '127.0.0.1', '[::1]']);
const loopbackHostnames = new Set(LOOPBACK_HOSTNAMES);

export function isLoopbackHost(hostname) {
  return typeof hostname === 'string' && loopbackHostnames.has(hostname);
}
