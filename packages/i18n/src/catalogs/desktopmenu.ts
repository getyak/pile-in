import type { NamespaceCatalogs } from "../types.js";

/**
 * The desktop application menu: the Pile In, File, Edit, View and Window menus.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
