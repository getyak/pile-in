import type { NamespaceCatalogs } from "../types.js";

/**
 * The retained Matrix runtime renderer: sending, media, verification, group participation and the errors it raises.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
