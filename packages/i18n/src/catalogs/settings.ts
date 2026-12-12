import type { NamespaceCatalogs } from "../types.js";

const en = {
  language: "Language",
  displayLanguage: "Display language",
  followSystem: "Follow system",
  languageHint: "Until you choose a language here, Pile In follows your system language.",
} as const;

export default {
  en,
  "zh-Hans": {
    language: "语言",
    displayLanguage: "显示语言",
    followSystem: "跟随系统",
    languageHint: "在此选择之前，Pile In 跟随系统语言。",
  },
  "zh-Hant": {
    language: "語言",
    displayLanguage: "顯示語言",
    followSystem: "跟隨系統",
    languageHint: "在此選擇之前，Pile In 跟隨系統語言。",
  },
  ja: {
    language: "言語",
    displayLanguage: "表示言語",
    followSystem: "システムに従う",
    languageHint: "ここで言語を選ぶまで、Pile In はシステムの言語に従います。",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
