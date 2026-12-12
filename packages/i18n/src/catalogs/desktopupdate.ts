import type { NamespaceCatalogs } from "../types.js";

/**
 * The desktop updater's status and error lines.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
