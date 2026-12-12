import type { NamespaceCatalogs } from "../types.js";

/**
 * The Matrix host and the shared command validation: connection, keys, rooms and the errors the host returns.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
