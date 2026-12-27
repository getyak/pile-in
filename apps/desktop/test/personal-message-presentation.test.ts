import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentTurn } from "../../personal/src/AgentConversation";
import { Avatar } from "../../personal/src/ContactAvatar";
import { ConversationTimeline } from "../../personal/src/ConversationTimeline";
import { ConversationList } from "../../personal/src/MessengerNavigation";
import type { Contact, Thread } from "../../personal/src/types";

const sender: Contact = { id: "agent_remote", kind: "agent", name: "研究伙伴", handle: "research", description: "", instructions: "", color: "teal", icon: "auto", version: 1, binding: null, availability: "ready" };
const thread: Thread = {
  id: "thr_fixture", kind: "group", title: "讨论", createdAt: "2026-11-11T00:00:00Z", updatedAt: "2026-11-11T00:00:00Z", status: "completed", summary: "", artifacts: [], decisions: [], events: [],
  messages: [{ id: "input", role: "user", text: "一个想法", createdAt: "2026-11-11T00:00:00Z" }, { id: "reply", role: "assistant", text: "先从最小的一步开始。", createdAt: "2026-11-11T00:00:01Z", runId: "run", contactId: sender.id, contactSnapshot: sender, artifactId: "artifact" }],
  runs: [{ id: "run", messageId: "input", connectionId: "con_original", mode: "connection", status: "completed", createdAt: "2026-11-11T00:00:00Z", contactSnapshot: sender }],
};
const render = (value = thread) => renderToStaticMarkup(createElement(ConversationTimeline, {
  thread: value, contacts: [{ ...sender, binding: { type: "connection", connectionId: "con_new" }, avatarService: "grokbot", avatarDataUrl: "data:image/png;base64,iVBORw0KGgoNEW=" }], serviceAvatars: { con_original: "muse", con_new: "grokbot" }, serviceImages: { con_new: "data:image/png;base64,iVBORw0KGgoNEW=" }, limit: 80,
  onMore() {}, onReply() {}, onContact() {}, onSource() {}, onRun() {}, onError() {}, busy: "",
}));

describe("personal message presentation", () => {
  it.each(["running", "needs_input"] as const)("keeps the latest group message and its date while %s", status => {
    const html = renderToStaticMarkup(createElement(ConversationList, {
      threads: [{ ...thread, status, pendingApprovals: status === "needs_input" ? 1 : 0,
        lastMessage: { text: "Visible reply", mine: true, contactId: sender.id, createdAt: "2026-11-10T01:02:03Z" } }],
      contacts: [sender], search: "", filter: "all", selected: null, loading: false, onOpen() {}, onNew() {},
    }));
    expect(html).toMatch(/data-testid="im-chat-preview">研究伙伴.*Visible reply/);
    expect(html).toContain("2026-11-10T01:02:03.000Z");
    if (status === "needs_input") expect(html).toContain("im-chat-attention");
  });
  it("does not advertise an empty chat's creation as a message", () => {
    const html = renderToStaticMarkup(createElement(ConversationList, {
      threads: [{ ...thread, lastMessage: null }], contacts: [], search: "", filter: "all",
      selected: null, loading: false, onOpen() {}, onNew() {},
    }));
    expect(html).not.toContain("<time");
    expect(html).toContain("im-chat-preview");
  });
  it("renders Markdown in the conversation preview without interactive or block content", () => {
    const html = renderToStaticMarkup(createElement(ConversationList, {
      threads: [{ ...thread, lastMessage: { text: "我是 **Codex**，用 `pnpm` 和 *测试*。\n\n[文档](https://example.com) ![示意图](https://example.com/image.png)\n\n- ~~旧方案~~" } }],
      contacts: [], search: "", filter: "all", selected: null, loading: false, onOpen() {}, onNew() {},
    }));
    expect(html).toContain("<strong>Codex</strong>");
    expect(html).toContain("<code>pnpm</code>");
    expect(html).toContain("<em>测试</em>");
    expect(html).toContain("<del>旧方案</del>");
    expect(html).toContain("文档");
    expect(html).toContain("示意图");
    expect(html).not.toMatch(/\*\*|https:\/\/example|<(?:a|img|p|ul|li|pre)\b/);
  });
  it("bounds the list preview while the conversation retains the full reply", () => {
    const tail = "完整回复结尾";
    const text = `**开头保留强调**\n\n${"消息正文 ".repeat(1500)}${tail}`;
    const html = renderToStaticMarkup(createElement(ConversationList, {
      threads: [{ ...thread, lastMessage: { text } }],
      contacts: [], search: "", filter: "all", selected: thread.id, loading: false, onOpen() {}, onNew() {},
    }));
    expect(html).toContain("<strong>开头保留强调</strong>");
    expect(html).not.toContain(tail);
    expect(render({ ...thread, messages: [thread.messages[0]!, { ...thread.messages[1]!, text }] })).toContain(tail);
  });
  it.each(["[文档]", "![示意图]"])("keeps the label when %s has a long destination", label => {
    const text = `${label}(https://example.com/${"long/".repeat(60)})`;
    const html = renderToStaticMarkup(createElement(ConversationList, {
      threads: [{ ...thread, lastMessage: { text } }],
      contacts: [], search: "", filter: "all", selected: thread.id, loading: false, onOpen() {}, onNew() {},
    }));
    expect(html).toContain(label.slice(label.indexOf("[") + 1, -1));
    expect(html).not.toMatch(/https:\/\/|\]\(/);
  });
  it("shows a bot's own raster avatar before its service logo", () => {
    const avatarDataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const html = renderToStaticMarkup(createElement(Avatar, { contact: { ...sender, avatarService: "grokbot", avatarDataUrl } }));
    expect(html).toContain(`src="${avatarDataUrl}"`);
    expect(html).toContain('data-avatar-source="bot"');
  });
  it("rejects arbitrary remote or active avatar URLs and preserves custom icons", () => {
    for (const avatarDataUrl of ["https://example.com/private", "data:image/svg+xml,<svg/>", "javascript:alert(1)"]) {
      const html = renderToStaticMarkup(createElement(Avatar, { contact: { ...sender, avatarService: "grokbot", avatarDataUrl } }));
      expect(html).not.toContain(avatarDataUrl);
      expect(html).toContain('data-avatar-source="grokbot"');
    }
    const html = renderToStaticMarkup(createElement(Avatar, { contact: { ...sender, icon: "research", avatarDataUrl: "data:image/png;base64,iVBORw0KGgo=" } }));
    expect(html).not.toContain("<img");
  });
  it("keeps a historical reply tied to its original connection after a contact is rebound", () => {
    const html = render();
    expect(html).toContain('data-avatar-source="muse"');
    expect(html).not.toContain('data-avatar-source="grokbot"');
    expect(html).toContain('aria-label="查看研究伙伴"');
  });
  it("shows direct reply content without duplicate identity or metadata", () => {
    const html = render({ ...thread, kind: "direct" });
    expect(html).toContain("先从最小的一步开始。");
    expect(html).not.toMatch(/im-message-meta|im-open-artifact|im-message-avatar|im-sender|<time/);
  });
  it("preserves an explicit persona icon instead of substituting a provider logo", () => {
    const html = renderToStaticMarkup(createElement(Avatar, { contact: { ...sender, icon: "research", avatarService: "muse" } }));
    expect(html).toContain('data-avatar-source="custom"');
    expect(html).not.toContain("<img");
  });
});

 it("names the failed group Bot and offers connection recovery when there is no receipt", () => {
  const value = { ...thread, messages: thread.messages.slice(0, 1), runs: [{ ...thread.runs[0]!, status: "unknown" as const, deliveryState: "unknown" as const, error: "尚未确认" }] };
  const html = render(value);
  expect(html).toContain("研究伙伴 · 结果待核查");
  expect(html).toContain("检查连接");
  expect(html).not.toContain("核查原任务");
 });

it("keeps vendor picker previews branded while role fallbacks are robots", () => {
  const vendor = renderToStaticMarkup(createElement(Avatar, { contact: { kind: "agent", name: "Codex", color: "blue", avatarAgent: "codex" } }));
  expect(vendor).toContain('data-avatar-source="codex"');
  const role = renderToStaticMarkup(createElement(Avatar, { contact: { ...sender, binding: { type: "local", localAgentId: "codex" } } }));
  expect(role).toContain('data-avatar-source="bottts"');
});

it("retains the provider mark on pre-avatar historical snapshots after upgrade", () => {
  const legacy = { ...sender, id: "agent_codex", avatarAgent: "codex" as const };
  const value: Thread = { ...thread, messages: thread.messages.map(m => m.role === "assistant" ? { ...m, contactId: legacy.id, contactSnapshot: legacy } : m), runs: [{ ...thread.runs[0]!, connectionId: undefined, localAgentId: "codex", mode: "codex", contactId: legacy.id, contactSnapshot: legacy }] };
  const html = renderToStaticMarkup(createElement(ConversationTimeline, { thread: value, contacts: [], serviceAvatars: {}, limit: 80,
    onMore() {}, onReply() {}, onContact() {}, onSource() {}, onRun() {}, onReaction() {}, onError() {}, busy: "" }));
  expect(html).toContain('data-avatar-source="codex"');
  expect(html).not.toContain('data-avatar-source="bottts"');
});

it("keeps links in tentative Web replies inert through disconnect and search", () => {
  const text = "[route](https://example.org/trail)";
  const show = (interactive: boolean, writing: boolean, reply?: string) => renderToStaticMarkup(createElement(AgentTurn, {
    name: "Guide", interactive, writing, turn: { id: "walk", text: "directions", partial: text, reply },
  }));
  for (const html of [show(true, true), show(true, false), show(false, false)]) {
    expect(html).toContain("route");
    expect(html).not.toContain("https://example.org/trail");
  }
  expect(show(true, false, text)).toContain('href="https://example.org/trail"');
});
