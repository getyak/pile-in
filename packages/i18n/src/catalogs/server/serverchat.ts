import type { NamespaceCatalogs } from "../../types.js";

/**
 * What the personal server answers with about conversations: contacts, messages, chat tools,
 * group rooms, decisions and artifacts.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
