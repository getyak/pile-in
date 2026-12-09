import { expect, it } from "vitest";
import { applyMention, filterMentions, matchesMention, mentionDetail, mentionQuery } from "../../personal/src/mention-search";

const contacts = [
  { id: "agent_zhang", name: "张三", handle: "zhangsan" },
  { id: "agent_zhang_review", name: "张三", handle: "zhangsan_fuhe", sourceName: "复核服务" },
  { id: "agent_trip", name: "旅行助手", handle: "trip_helper" },
  { id: "agent_oasis", name: "绿洲", handle: "oasis" },
  { id: "agent_codex", name: "Codex", handle: "codex" },
];
const ids = (query: string) => filterMentions(contacts, query).map(contact => contact.id);
const both = ["agent_zhang", "agent_zhang_review"];

it("finds a Chinese name as it is written, in full pinyin and by initials", () => {
  expect(ids("张")).toEqual(both);
  expect(ids("张三")).toEqual(both);
  expect(ids("zhang")).toEqual(both);
  expect(ids("zhangs")).toEqual(both);
  expect(ids("zhangsan")).toEqual(both);
  expect(ids("zs")).toEqual(both);
  expect(ids("Z")).toEqual(both);
  expect(ids("")).toHaveLength(contacts.length);
});

it("reads pinyin for a name whose handle does not give it away", () => {
  expect(ids("lvxing")).toEqual(["agent_trip"]);
  expect(ids("luxing")).toEqual(["agent_trip"]);
  expect(ids("lxzs")).toEqual(["agent_trip"]);
  expect(ids("lvzhou")).toEqual(["agent_oasis"]);
  expect(ids("luzhou")).toEqual(["agent_oasis"]);
  expect(ids("l")).toEqual(["agent_trip", "agent_oasis"]);
});

it("keeps matching handles and names that are not Chinese", () => {
  expect(ids("trip")).toEqual(["agent_trip"]);
  expect(ids("trip_h")).toEqual(["agent_trip"]);
  expect(ids("cod")).toEqual(["agent_codex"]);
  expect(ids("Codex")).toEqual(["agent_codex"]);
  expect(ids("旅行")).toEqual(["agent_trip"]);
});

it("never matches more of a name than it has", () => {
  const zhang = { name: "张三", handle: "zs" };
  expect(matchesMention(zhang, "zhangsan")).toBe(true);
  expect(matchesMention(zhang, "zhangsanx")).toBe(false);
  expect(matchesMention(zhang, "zhangsanfeng")).toBe(false);
  expect(matchesMention(zhang, "zz")).toBe(false);
});

it("searches by pinyin only for letters and digits", () => {
  const hidden = { name: "张三", handle: "zs_agent" };
  expect(matchesMention(hidden, "zhangsan")).toBe(true);
  expect(matchesMention(hidden, "zhang_")).toBe(false);
  expect(matchesMention(hidden, "zs_")).toBe(true);
});

it("answers to the reading a name actually uses as well as the dictionary default", () => {
  const surname: [string, string, string][] = [
    ["曾", "zeng", "ceng"], ["单", "shan", "dan"], ["仇", "qiu", "chou"], ["查", "zha", "cha"], ["区", "ou", "qu"],
    ["解", "xie", "jie"], ["朴", "piao", "pu"], ["行", "hang", "xing"], ["乐", "yue", "le"], ["长", "chang", "zhang"],
    ["重", "chong", "zhong"], ["传", "zhuan", "chuan"], ["藏", "zang", "cang"], ["率", "shuai", "lv"], ["陆", "liu", "lu"],
    ["万", "mo", "wan"], ["叶", "xie", "ye"], ["殷", "yan", "yin"], ["翟", "zhai", "di"], ["覃", "qin", "tan"],
    ["员", "yun", "yuan"], ["盖", "ge", "gai"], ["尉", "yu", "wei"], ["乘", "sheng", "cheng"], ["柏", "bo", "bai"],
    ["薄", "bo", "bao"], ["秘", "bi", "mi"], ["盛", "cheng", "sheng"], ["强", "jiang", "qiang"], ["茜", "xi", "qian"],
    ["娜", "nuo", "na"], ["地", "di", "de"], ["还", "huan", "hai"], ["得", "dei", "de"], ["没", "mo", "mei"],
  ];
  for (const [name, used, fallback] of surname) {
    const contact = { name, handle: "hidden" };
    expect(matchesMention(contact, used), `${name} should answer to ${used}`).toBe(true);
    expect(matchesMention(contact, fallback), `${name} should still answer to ${fallback}`).toBe(true);
  }
});

it("keeps a name findable when one of its characters has no reading", () => {
  const rare = { name: "张㐀", handle: "rare" };
  expect(matchesMention(rare, "张")).toBe(true);
  expect(matchesMention(rare, "zhang")).toBe(true);
  expect(matchesMention(rare, "z")).toBe(true);
  expect(matchesMention(rare, "zhangsan")).toBe(false);
  expect(matchesMention({ name: "㐀", handle: "rare" }, "㐀")).toBe(true);
});

it("reads a mixed name as its runs and Han characters", () => {
  const mixed = { name: "Agent 张三", handle: "mixed" };
  expect(matchesMention(mixed, "agent")).toBe(true);
  expect(matchesMention(mixed, "agentzhangsan")).toBe(true);
  expect(matchesMention(mixed, "azs")).toBe(true);
  // A query is either whole syllables or initials, never a mix of the two.
  expect(matchesMention(mixed, "agentzs")).toBe(false);
});

it("reads what follows an @ and leaves other text alone", () => {
  expect(mentionQuery("你好 @张")).toBe("张");
  expect(mentionQuery("@")).toBe("");
  expect(mentionQuery("第一行\n@zhang")).toBe("zhang");
  expect(mentionQuery("邮件@example.com")).toBeUndefined();
  expect(mentionQuery("没有提及")).toBeUndefined();
});

it("sends the handle of the contact that was picked, never what was typed to find it", () => {
  expect(applyMention("改成三天 @zhang", "trip_helper")).toBe("改成三天 @trip_helper ");
  expect(applyMention("@张", "zhangsan")).toBe("@zhangsan ");
  // Pinyin was only the search; the message carries the handle of the contact that was picked.
  expect(applyMention("@lvxing", "trip_helper")).toBe("@trip_helper ");
  expect(applyMention("@zs", "zhangsan_fuhe")).toBe("@zhangsan_fuhe ");
  // An address is not a mention, so it keeps its own text and the handle goes after it.
  expect(applyMention("邮件@example.com", "zhangsan")).toBe("邮件@example.com @zhangsan ");
  // A mention that is not at the end is left exactly as it was.
  expect(applyMention("hello @zhang world", "trip_helper")).toBe("hello @zhang world @trip_helper ");
  // Only the mention the composer is searching for is replaced.
  expect(applyMention("第一行\n@zhang", "trip_helper")).toBe("第一行\n@trip_helper ");
  expect(applyMention("没有提及", "zhangsan")).toBe("没有提及 @zhangsan ");
  expect(applyMention("", "zhangsan")).toBe("@zhangsan ");
  expect(applyMention("改成三天 ", "trip_helper")).toBe("改成三天 @trip_helper ");
});

it("tells two same names apart by what actually differs between them", () => {
  const fromService = { name: "张三", handle: "zhangsan", sourceName: "复核服务", description: "核对路况" };
  const fromDevice = { name: "张三", handle: "zhangsan_fuhe", providerName: "本机 codex", description: "写初稿" };
  const both = [fromService, fromDevice];
  expect(mentionDetail(fromService)).toBe("@zhangsan");
  expect(mentionDetail(fromService, both)).toBe("@zhangsan · 复核服务");
  expect(mentionDetail(fromDevice, both)).toBe("@zhangsan_fuhe · 本机 codex");
  // A source they share says nothing, so the row falls through to what differs.
  const sameSource = { name: "张三", handle: "zhangsan", sourceName: "本机", description: "核对路况" };
  const sameSourceToo = { name: "张三", handle: "zhangsan_fuhe", sourceName: "本机", description: "写初稿" };
  expect(mentionDetail(sameSource, [sameSource, sameSourceToo])).toBe("@zhangsan · 核对路况");
  expect(mentionDetail(sameSourceToo, [sameSource, sameSourceToo])).toBe("@zhangsan_fuhe · 写初稿");
  // Nothing tells them apart but the handle, which is always shown.
  const twins = [{ name: "张三", handle: "zhangsan" }, { name: "张三", handle: "zhangsan_fuhe" }];
  expect(mentionDetail(twins[0], twins)).toBe("@zhangsan");
  expect(mentionDetail({ name: "李四", handle: "lisi", description: "写初稿" })).toBe("@lisi");
  const long = { name: "王五", handle: "wangwu", description: "核对冬季路况并给出结论以及需要人工确认的部分" };
  expect(mentionDetail(long, [long, { name: "王五", handle: "wangwu2" }])).toBe("@wangwu · 核对冬季路况并给出结论以及需要人工确…");
  // One identity listed twice is still one identity: only a different handle can make a source shared.
  const listedTwice = { name: "张三", handle: "zhangsan", sourceName: "复核服务" };
  expect(mentionDetail(listedTwice, [listedTwice, { ...listedTwice }])).toBe("@zhangsan · 复核服务");
});
