import type { NamespaceCatalogs } from "../../types.js";

/**
 * What the personal server answers with about friends: the account, groups, media, mobile
 * sources and the friend Agent host.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
