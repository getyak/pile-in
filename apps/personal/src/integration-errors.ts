/**
 * Only an MCP handshake can be authorized in a browser, and the workspace says
 * so in its own hint: an Agent Card that demands a token shares the error code
 * but has no browser route. The hint is data, so it survives every language the
 * message is rendered in.
 */
export const offersBrowserAuthorization = (hint: string, code: string) =>
  hint === "browser_authorization" && ["integration_auth_required", "integration_auth_rejected"].includes(code);
