import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setActiveLocale } from "../../personal/src/i18n";
import { beforeEach, expect, it } from "vitest";
import { ListToolbar } from "../../personal/src/MessengerNavigation";

beforeEach(() => setActiveLocale("en"));

const toolbar = (syncFailed: boolean) => renderToStaticMarkup(createElement(ListToolbar, {
  screen: "chats", archived: false, onArchive() {}, search: "", filter: "all", attention: 0,
  inputRef: { current: null }, onSearch() {}, onFilter() {}, onNew() {}, syncFailed,
}));

it("renders incomplete chat sync as a toolbar status with hover details", () => {
  const html = toolbar(true);
  expect(html).toContain('data-testid="im-account-history-error"');
  expect(html).toContain('role="status"');
  expect(html).toContain('tabindex="0"');
  expect(html).toContain('aria-label="Chat sync incomplete"');
  expect(html).toContain('data-testid="im-account-history-tooltip"');
  expect(html).toContain('role="tooltip"');
  expect(html).toContain("Chat sync is incomplete. The last saved history is still available. This Mac will retry.");
  expect(html).not.toContain("im-list-note");
});

it("does not show a sync indicator after chat sync recovers", () => {
  const html = toolbar(false);
  expect(html).not.toContain("im-account-history-error");
  expect(html).not.toContain("Chat sync is incomplete");
});
