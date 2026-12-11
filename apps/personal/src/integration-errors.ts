/**
 * Only an MCP handshake can be authorized in a browser, and the workspace says
 * so in its own message: an Agent Card that demands a token shares the error
 * code but has no browser route.
 */
export const offersBrowserAuthorization = (message: string, code: string) =>
  ["integration_auth_required", "integration_auth_rejected"].includes(code) && message.includes("浏览器授权");
