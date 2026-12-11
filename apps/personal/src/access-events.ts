/**
 * Saved MCP access lives on the server, but two editors and the chat tool
 * panel can each be open on the same connection. Whoever saves announces it
 * here, so the others reload instead of showing a scope that is no longer
 * what will be used.
 */
export const ACCESS_CHANGED = "agentroom:mcp-access-changed";

export const announceAccessChanged = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ACCESS_CHANGED));
};
