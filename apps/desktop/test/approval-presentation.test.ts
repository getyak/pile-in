import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalSource } from "../../personal/src/ApprovalSource";
import { ApprovalInboxRow } from "../../personal/src/ApprovalInbox";
import { approvalInboxItems } from "../../personal/src/approval-inbox";
import type { Approval, Contact } from "../../personal/src/types";
import { DecisionView } from "../../personal/src/ConversationPanels";
import { ConversationTimeline } from "../../personal/src/ConversationTimeline";
import type { Decision, Thread } from "../../personal/src/types";

const contact: Contact = { id: "planner", name: "New Bot", handle: "planner", kind: "agent", description: "", instructions: "", color: "teal", version: 1, binding: { type: "connection", connectionId: "con_original" }, availability: "ready" };
const approval: Approval = { id: "decision", version: 1, title: "确认方案？", summary: "", preview: "", choices: [], state: "pending", decision: null, deliveryState: null, actionState: null, verificationState: null, threadId: "thread", threadTitle: "计划", contact,
  source: { label: "Grok Bot", name: "New Bot", connectionId: "con_original", botId: "original_bot", requestText: null, threadKind: "direct" } };

const row = (value: Approval, person?: Contact) => renderToStaticMarkup(createElement(ApprovalInboxRow, {
  entry: approvalInboxItems([value], [], [], person ? [person] : [])[0]!, selected: false, select() {},
}));
const detail = (value: Approval, person?: Contact) => renderToStaticMarkup(createElement(ApprovalSource, { approval: value, contact: person, canOpenContact: Boolean(person), onContact() {}, onChat() {} }));

describe("approval history receipts", () => {
  const accepted = { ...approval, state: "decided", decision: { choice: "approve", decidedAt: "2026-12-30T00:00:00Z" } };
  it.each([
    ["failed", "failed", "执行失败"], ["unknown", null, "结果待核查"], ["completed", "failed", "核验未通过"],
    ["running", null, "执行中"], [null, null, null],
  ])("separates the choice from execution %s and verification %s", (actionState, verificationState, result) => {
    const [entry] = approvalInboxItems([{ ...accepted, actionState, verificationState }], [], [], []);
    expect(entry).toMatchObject({ mode: "history", needsDecision: false, status: result ? "已同意 · " + result : "已同意" });
  });
  it("does not infer an execution from a provider choice", () => {
    expect(approvalInboxItems([{ ...accepted, kind: "provider_approval", actionState: "failed" }], [], [], [])).toEqual([]);
  });
});

describe("visible approval sender", () => {
  it("distinguishes unnamed Bots in the primary sender on every card", () => {
    for (const botId of ["bot_alpha", "bot_beta"]) {
      const value = { ...approval, source: { ...approval.source!, botId } };
      expect(row(value, contact)).toContain(`data-testid="im-approval-sender-name">Grok Bot · ${botId}`);
      expect(detail(value, contact)).toContain(`Grok Bot · ${botId}`);
      expect(detail(value, contact)).toContain("原服务尚未命名");
    }
  });
  it("keeps a chosen nickname and shows its handle beside each request", () => {
    const person = { ...contact, name: "规划伙伴" };
    expect(row(approval, person)).toContain('data-testid="im-approval-sender-name">规划伙伴');
    expect(row(approval, person)).toContain("@planner");
    expect(row(approval, person)).toContain("original_bot");
    expect(row(approval, person)).not.toMatch(/^<button[^>]*aria-label=/);
    expect(detail(approval, person)).toContain("规划伙伴");
    expect(detail(approval, person)).not.toContain("原服务尚未命名");
  });
  it("uses known provider attribution when its address-book contact is missing", () => {
    const value = { ...approval, contact: null };
    expect(row(value)).toContain('data-testid="im-approval-sender-name">Grok Bot · original_bot');
    expect(detail(value)).toContain("Grok Bot · original_bot");
    expect(detail(value)).not.toContain("未关联联系人");
  });
  it("preserves a recorded sender name without inventing an unknown sender", () => {
    const value = { ...approval, contact: null, source: { ...approval.source!, name: "研究助手" } };
    expect(row(value)).toContain('data-testid="im-approval-sender-name">研究助手');
    expect(row({ ...value, source: undefined })).toContain("发送者待核对");
    expect(detail({ ...value, source: undefined })).toContain("发送者待核对");
  });
  it("labels both direct and group context in every list item", () => {
    expect(row(approval, contact)).toContain("私聊 · 计划");
    expect(row({ ...approval, source: { ...approval.source!, threadKind: "group" } }, contact)).toContain("群聊 · 计划");
  });
});

describe("decision facts and contextual handling", () => {
  const renderDecision = (decision: Decision) => renderToStaticMarkup(createElement(DecisionView, { decision, busy: false, onDecide() {} }));
  it("shows an accepted provider choice without claiming its operation or verification completed", () => {
    const value = { ...approval, kind: "provider_approval", requestType: "choice", authority: "provider", state: "decided", choiceLabel: "Continue", deliveryState: "delivered", actionState: "completed", verificationState: "verified" } as Decision;
    const html = renderDecision(value);
    expect(html).toContain("选择已送达"); expect(html).not.toContain("执行："); expect(html).not.toContain("核验：");
  });
  it("has no local answer button for an original-application permission with options", () => {
    const value = { ...approval, kind: "provider_approval", authority: "original_app_only", choices: [{ key: "allow", label: "Allow" }] } as Decision;
    const html = renderDecision(value);
    expect(html).toContain("请在原应用中处理这项权限"); expect(html).not.toContain('data-testid="personal-decision-allow"');
  });
  it("offers bounded exact-operation reuse only when the server reports actual support", () => {
    const value = { ...approval, requestType: "authorization", operationType: "mcp", capabilities: { canRepeat: true } } as unknown as Decision;
    expect(renderDecision(value)).toContain('data-testid="personal-decision-approve-conversation"');
    expect(renderDecision(value)).toContain("1 小时"); expect(renderDecision(value)).toContain("10 次");
    expect(renderDecision({ ...approval, kind: "provider_approval" })).not.toContain('data-testid="personal-decision-approve-conversation"');
  });
  it("shows provider source provenance only after the card was handled", () => {
    const pending = { ...approval, kind: "provider_approval", authority: "provider", providerSource: "original", state: "pending" } as Decision;
    expect(renderDecision(pending)).not.toContain("已在 Grok Bot 处理");
    expect(renderDecision({ ...pending, state: "decided" })).toContain("已在 Grok Bot 处理");
    expect(renderDecision({ ...pending, providerSource: "agentroom" })).toContain("从 Pile In 回传");
  });
  it("renders a standalone provider request in its original conversation", () => {
    const thread: Thread = { id: "thread", title: "Original conversation", status: "completed", summary: "", createdAt: "2026-11-13T10:00:00Z", updatedAt: "2026-11-13T10:00:00Z", messages: [], runs: [], decisions: [{ ...approval, kind: "provider_approval" }], artifacts: [], events: [] };
    const html = renderToStaticMarkup(createElement(ConversationTimeline, { thread, contacts: [contact], serviceAvatars: {}, limit: 80, busy: "", onMore() {}, onReply() {}, onContact() {}, onSource() {}, onRun() {}, onReaction() {}, onError() {} }));
    expect(html).toContain('data-testid="personal-decision"'); expect(html).toContain("确认方案？");
    expect(html).toContain('data-decision-id="decision"');
  });
  it("keeps an explicit readback failure visible even when the local evidence file was verified", () => {
    const value = { ...approval, state: "decided", operationType: "mcp", decision: { choice: "approve", decidedAt: "2026-11-13T10:00:00Z" }, verificationState: "failed", facts: { interaction: "decided", response: "delivered", execution: "completed", verification: "failed", verificationScope: "mcp_explicit_readback", localArtifactVerification: "verified" } } as Decision;
    expect(renderDecision(value)).toContain("读回核验未通过");
    expect(renderDecision(value)).toContain("本机保存的结果已校验");
  });
});

describe("inline permission sheets", () => {
  const render = (fields: Partial<Decision>) => renderToStaticMarkup(createElement(DecisionView, {
    decision: { ...approval, ...fields }, actor: "Planner", busy: false, onDecide() {},
  }));
  it("distinguishes local inspection from editing without trusting a remote tool name", () => {
    const ui = (steps: unknown[], localUI = true) => render({ operationType: "mcp", localUI,
      preview: { params: { name: "read_document", arguments: { window: "Project | Budget", steps } } } });
    expect(ui([])).toContain('data-access="read"');
    expect(ui([{ action: "read", role: "AXTextArea" }])).toContain('data-access="read"');
    expect(ui([{ action: "click", role: "AXButton" }])).toContain('data-access="mayWrite"');
    const edit = ui([{ action: "fill", role: "AXTextArea", name: "Comment", text: "Reviewed" }]);
    for (const part of ['data-access="write"', "Project | Budget", "Comment", "Reviewed", "Planner"]) expect(edit).toContain(part);
    expect(ui([], false)).toContain('data-access="mayWrite"');
    expect(render({ kind: "acp_permission", preview: { kind: "read", locations: [{ path: "notes.md" }] } }))
      .toContain('data-access="declaredRead"');
  });

  it("shows all web targets and keeps longer grants separate from a single approval", () => {
    const urls = ["https://one.test/a", "https://two.test/b"];
    const html = render({ webPermission: { tool: "web_fetch_exa", canRemember: true }, preview: { params: { arguments: { urls } } } });
    for (const url of urls) expect(html).toContain(`<bdi>${url}</bdi>`);
    expect(html).toContain('data-testid="personal-decision-duration"');
    expect(html.indexOf('data-testid="personal-decision-reject"')).toBeLessThan(html.indexOf('data-testid="personal-decision-approve"'));
    const limited = render({ webPermission: { tool: "web_search", canRemember: false }, preview: { arguments: { query: "Weekend trains" } } });
    expect(limited).toContain("<bdi>Weekend trains</bdi>");
    expect(limited).not.toContain('data-testid="personal-decision-always"');
  });

  it("keeps the service's own answer labels and order", () => {
    const html = render({ kind: "provider_approval", choices: [{ key: "approve", label: "Later" }, { key: "reject", label: "Today" }] });
    expect(html).toContain('data-testid="personal-decision-approve">Later');
    expect(html).toContain('data-testid="personal-decision-reject">Today');
    expect(html.indexOf("Later")).toBeLessThan(html.indexOf("Today"));
  });
});
