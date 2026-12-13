import type { NamespaceCatalogs } from "../../types.js";

/**
 * What the personal server answers with on its own routes: request validation, the store, sign-in and
 * every message that belongs to no single feature.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
