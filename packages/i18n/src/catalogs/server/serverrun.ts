import type { NamespaceCatalogs } from "../../types.js";

/**
 * What the personal server answers with about runs: execution, creation, agent configuration,
 * scheduling and the tools a run may call.
 */
const en = {} as const;

export default {
  en,
  "zh-Hans": {},
  "zh-Hant": {},
  ja: {},
} satisfies NamespaceCatalogs<keyof typeof en>;
