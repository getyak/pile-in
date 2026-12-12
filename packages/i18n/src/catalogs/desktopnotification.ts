import type { NamespaceCatalogs } from "../types.js";

/**
 * Desktop notifications: the personal workspace's inbox copy and its test notification.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
