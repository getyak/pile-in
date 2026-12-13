import type { NamespaceCatalogs } from "../types.js";

const en = {
  language: "Language",
  displayLanguage: "Display language",
  followSystem: "Follow system",
  languageHint: "Pile In starts in Simplified Chinese. Choose a language here, or follow your system language.",
} as const;

export default {
  en,
  "zh-Hans": {
    language: "语言",
    displayLanguage: "显示语言",
    followSystem: "跟随系统",
    languageHint: "Pile In 默认使用简体中文。可在此选择语言，或改为跟随系统语言。",
  },
  "zh-Hant": {
    language: "語言",
    displayLanguage: "顯示語言",
    followSystem: "跟隨系統",
    languageHint: "Pile In 預設使用簡體中文。可在此選擇語言，或改為跟隨系統語言。",
  },
  ja: {
    language: "言語",
    displayLanguage: "表示言語",
    followSystem: "システムに従う",
    languageHint: "Pile In の既定言語は簡体字中国語です。ここで言語を選ぶか、システムの言語に従うこともできます。",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
