import type { NamespaceCatalogs } from "../types.js";

/**
 * Native dialogs the desktop main process shows: pairing, directory choices, test mode and saved replies.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
