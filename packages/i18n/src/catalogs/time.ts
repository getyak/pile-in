import type { NamespaceCatalogs } from "../types.js";

const en = {
  yesterday: "Yesterday",
  unknown: "Unknown time",
} as const;

export default {
  en,
  "zh-Hans": {
    yesterday: "昨天",
    unknown: "时间未知",
  },
  "zh-Hant": {
    yesterday: "昨天",
    unknown: "時間未知",
  },
  ja: {
    yesterday: "昨日",
    unknown: "時刻不明",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
