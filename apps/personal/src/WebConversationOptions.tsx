import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "./group-conversation.css";
import { ArrowDown, ArrowUp, Archive, ArchiveRestore, Bell, BellOff, Ellipsis, Laptop, Mail, MailOpen, Pin, PinOff, ShieldCheck, Users } from "lucide-react";
import type { ConversationOrganization, ConversationPreferenceField } from "./conversation-preferences";
import { t } from "@agentstudio/i18n";
import { closeRosterOnEscape, navigateFilters, useInboxMenu } from "./inbox-menu";
import { useI18n } from "./use-i18n";

function closeMenu(button: HTMLButtonElement) {
  const details = button.closest("details");
  if (!details) return;
  details.open = false;
  details.querySelector("summary")?.focus();
}

export type ConversationAction = { id: string; label: string; icon: ReactNode; open(): void };
export type GroupAction = ConversationAction;

export function DirectChatActions({ title, actions, model }: {
  title: string; actions: ConversationAction[]; model?: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  const [compact, setCompact] = useState(false);
  const [lastAction, setLastAction] = useState<string>();
  const target = actions.find(action => action.id === lastAction) ?? actions[0];
  // Measure the chat pane itself. The sidebar can be hidden without resizing the window.
  const minimumWidth = model ? 640 : 480;
  useLayoutEffect(() => {
    const element = container.current;
    const header = element?.closest("header");
    if (!element || !header) return;
    if (restore.current) {
      element.querySelector<HTMLElement>("[data-dialog-return]")?.focus({ preventScroll: true });
      restore.current = false;
    }
    function measure() {
      const width = header?.clientWidth;
      if (!width || compact === (width < minimumWidth)) return;
      restore.current = !!element?.contains(document.activeElement);
      setCompact(width < minimumWidth);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [compact, minimumWidth]);
  return <>{model}<div className="im-direct-actions" ref={container} data-dialog-focus-group=""
    onFocusCapture={event => {
      if (event.target.dataset.command) setLastAction(event.target.dataset.command);
    }}>
    {compact ? <WebConversationOptions inHeader title={title} directActions={actions} />
      : actions.map(action => <button key={action.id} type="button" data-testid={action.id} className="im-icon"
        data-command={action.id} data-dialog-return={target === action ? "" : undefined}
        title={action.label} aria-label={action.label} aria-haspopup="dialog"
        onClick={event => { event.currentTarget.focus(); action.open(); }}>{action.icon}</button>)}
  </div></>;
}

export function WebConversationOptions({ organization, groupActions, directActions, requests, conversation, title, inHeader = false, openLocal, manageGroup, approvalHistory, reading, earlier, later }: {
  groupActions?: GroupAction[]; directActions?: ConversationAction[]; requests?: number;
  organization?: ConversationOrganization; conversation?: string; title: string; inHeader?: boolean;
  manageGroup?: () => void;
  openLocal?: () => void;
  approvalHistory?: { count: number; open: () => void };
  earlier?: string; later?: string;
  reading?: { unread: boolean; pending: boolean; toggle(): void };
}) {
  useI18n();
  const onToggle = useInboxMenu();
  const commands = directActions ?? groupActions;
  const key = organization?.available(conversation) ? conversation : undefined;
  if (!key && !commands?.length && !reading && !openLocal && !manageGroup && !approvalHistory) return null;
  const preference = key ? organization?.preferences?.get(key) : undefined;
  const pending = Boolean(key && organization?.pending.has(key));
  const actions: [ConversationPreferenceField, string, typeof Pin][] = key ? [
    ["pinned", preference?.pinned ? t("chatlist.pin.unpin") : t("chatlist.pin.pin"), preference?.pinned ? PinOff : Pin],
    ["archived", preference?.archived ? t("chatlist.menu.restore") : t("chatlist.menu.archive"), preference?.archived ? ArchiveRestore : Archive],
  ] : [];
  if (key && organization?.canMute(key)) actions.push(["muted", preference?.muted ? t("chatlist.menu.unmute") : t("chatlist.menu.mute"), preference?.muted ? Bell : BellOff]);
  return <details className={`web-conversation-options${inHeader ? " web-conversation-options-header" : ""}`}
    data-chat-menu={commands ? true : undefined} onToggle={onToggle}
    onKeyDown={event => {
      closeRosterOnEscape(event);
      if (event.key !== "Escape") navigateFilters(event);
    }}>
    <summary className="web-icon-button" aria-label={t("chatmedia.options.menu.label", { title })}
      data-dialog-return={directActions ? "" : undefined}
      data-testid={directActions ? "im-direct-more" : groupActions && !organization ? "im-group-more" : "web-chat-organization-menu"}>
      <Ellipsis size={20} aria-hidden="true" />
      {Boolean(requests) && <small>{requests}</small>}
    </summary>
    <div className="web-conversation-option-actions">
      {manageGroup && <button type="button" className="web-button" data-testid="im-account-group-manage"
        aria-haspopup="dialog" onClick={event => { closeMenu(event.currentTarget); manageGroup(); }}>
        <Users size={16} aria-hidden="true" />{t("contacts.group.titleManage")}
      </button>}
      {commands?.map(action => <button key={action.id} type="button" className="web-button" data-testid={action.id}
        data-command={directActions ? action.id : undefined} aria-haspopup="dialog"
        onClick={event => {
          if (directActions) event.currentTarget.focus();
          closeMenu(event.currentTarget);
          action.open();
        }}>
        {action.icon}{action.label}
      </button>)}
      {approvalHistory && <button type="button" className="web-button" data-testid="im-chat-approval-history-open"
        aria-haspopup="dialog" onClick={event => {
          closeMenu(event.currentTarget);
          approvalHistory.open();
        }}>
        <ShieldCheck size={16} aria-hidden="true" />{t("runs.details.decisions")} · {approvalHistory.count}
      </button>}
      {openLocal && <button type="button" className="web-button" data-testid="im-execution-thread" onClick={event => { closeMenu(event.currentTarget); openLocal(); }}>
        <Laptop size={16} aria-hidden="true" />{t("messenger.contact.openLocalChat")}
      </button>}
      {reading && <button type="button" className="web-button" disabled={reading.pending}
        data-testid={reading.unread ? "web-chat-mark-read" : "web-chat-mark-unread"}
        onClick={event => {
          closeMenu(event.currentTarget);
          reading.toggle();
        }}>{reading.unread ? <><MailOpen size={16} aria-hidden="true" />{t("chatlist.menu.markRead")}</> : <><Mail size={16} aria-hidden="true" />{t("chatlist.menu.markUnread")}</>}</button>}
      {key && organization && preference?.pinned && ([-1, 1] as const).map(direction => {
        const other = direction === -1 ? earlier : later;
        if (!other) return null;
        return <button type="button" className="web-button" key={direction}
          data-testid={direction === -1 ? "web-pin-earlier" : "web-pin-later"}
          onClick={event => {
            closeMenu(event.currentTarget);
            void organization.swap(key, other);
          }}>{direction === -1 ? <><ArrowUp size={16} />{t("chatlist.menu.moveUp")}</> :
            <><ArrowDown size={16} />{t("chatlist.menu.moveDown")}</>}</button>;
      })}
      {key && organization && actions.map(([field, label, Icon]) =>
        <button type="button" className="web-button" key={field} disabled={pending}
          data-testid={`web-chat-organization-${field}`}
          onClick={event => {
            closeMenu(event.currentTarget);
            void organization.update(key, field, !preference?.[field]);
          }}><Icon size={16} aria-hidden="true" />{label}</button>)}
    </div>
  </details>;
}
