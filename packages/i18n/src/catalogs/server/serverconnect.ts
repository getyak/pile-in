import type { NamespaceCatalogs } from "../../types.js";

/**
 * What the personal server answers with about connections: MCP, integrations, A2A, remote
 * nodes, sharing, federated agents and the assistant catalogue.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
