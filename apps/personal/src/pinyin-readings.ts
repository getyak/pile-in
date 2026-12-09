import { PINYIN_SYLLABLES, PINYIN_UMLAUT_SPELLINGS } from "./pinyin-data";

/**
 * Readings a name can use that the single-character default misses.
 *
 * The generated table reads a lone character the way a dictionary does, which is often the common-word
 * reading rather than the one a name uses: 曾 as a surname is zeng, 长 in 长度 is chang, 地 in 地方 is di.
 * Every entry here is additive — it can only make a contact answer to one more spelling. It never hides a
 * contact and never changes who a mention reaches, because what gets sent is the selected contact's handle.
 */
export const EXTRA_READINGS: Readonly<Record<string, readonly string[]>> = {
  // Surnames that read differently from the common word.
  "曾": ["zeng"], "单": ["shan", "chan"], "仇": ["qiu"], "查": ["zha"], "区": ["ou"], "解": ["xie"],
  "朴": ["piao"], "行": ["hang"], "乐": ["yue"], "长": ["chang"], "重": ["chong"], "传": ["zhuan"],
  "藏": ["zang"], "率": ["shuai"], "陆": ["liu"], "万": ["mo"], "叶": ["xie"], "殷": ["yan"],
  "翟": ["zhai"], "覃": ["qin"], "乜": ["nie"], "员": ["yun"], "郇": ["xun"], "盖": ["ge"],
  "句": ["gou"], "尉": ["yu"], "蔚": ["yu"], "乘": ["sheng"], "贾": ["gu"], "石": ["dan"],
  "柏": ["bo"], "薄": ["bo"], "秘": ["bi"], "盛": ["cheng"], "强": ["jiang"], "繁": ["po"],
  // Readings a given name or a role description can use.
  "茜": ["xi"], "娜": ["nuo"], "晟": ["sheng"], "蔓": ["wan"], "筠": ["jun"], "核": ["hu"],
  "莎": ["suo"], "伽": ["qie", "ga"],
  // Everyday polyphones that turn up in Agent names and task titles.
  "落": ["la", "lao"], "了": ["liao"], "着": ["zhuo", "zhao"], "地": ["di"], "得": ["dei"],
  "还": ["huan"], "都": ["du"], "没": ["mo"], "觉": ["jiao"], "校": ["jiao"], "降": ["xiang"],
  "角": ["jue"], "奇": ["ji"], "契": ["xie"], "稽": ["qi"], "圈": ["juan"], "雀": ["qiao"],
  "亲": ["qing"], "似": ["shi"], "术": ["zhu"], "说": ["shui"], "宿": ["xiu"], "提": ["di"],
  "调": ["tiao"], "拓": ["tuo"], "尾": ["yi"], "吓": ["he"], "巷": ["hang"], "削": ["xiao"],
  "血": ["xie"], "咽": ["ye"], "钥": ["yue"], "遗": ["wei"], "吁": ["yu"], "熨": ["yu"],
  "择": ["zhai"], "扎": ["za"], "轧": ["zha"], "粘": ["nian"], "幢": ["zhuang"], "琢": ["zhuo"],
  "仔": ["zai"],
};

let table: Map<string, readonly string[]> | undefined;

function buildTable() {
  const readings = new Map<string, string[]>();
  for (const [syllable, hanzi] of PINYIN_SYLLABLES) {
    for (const character of hanzi) readings.set(character, [syllable]);
  }
  for (const [character, spelling] of Object.entries(PINYIN_UMLAUT_SPELLINGS)) readings.get(character)?.push(spelling);
  for (const [character, spellings] of Object.entries(EXTRA_READINGS)) {
    const known = readings.get(character) ?? [];
    for (const spelling of spellings) if (!known.includes(spelling)) known.push(spelling);
    readings.set(character, known);
  }
  return readings;
}

/** Every toneless spelling one character answers to; empty when this table has no reading for it. */
export function readingsOf(character: string): readonly string[] {
  return (table ??= buildTable()).get(character) ?? [];
}
