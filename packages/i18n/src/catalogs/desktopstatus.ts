import type { NamespaceCatalogs } from "../types.js";

/**
 * What the desktop main process reports about the personal workspace, its services and its artifacts.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
