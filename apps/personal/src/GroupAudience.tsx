import { groupAudience, type GroupDraft } from "./group-audience";
import { useDraftTransfer } from "./MessageActions";
import type { Contact, Thread } from "./types";
import { useI18n } from "./use-i18n";

export type PrivateChat = (person: Contact) => { destination?: string; open(): void } | undefined;

export function GroupAudience({ thread, contacts, draft, change, privateChat, disabled }: {
  thread: Thread;
  contacts: Contact[];
  draft: GroupDraft;
  change(text: string): void;
  privateChat?: PrivateChat;
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const route = groupAudience(thread, contacts, draft);
  const direct = route?.requested && privateChat?.(route.requested);
  const stage = useDraftTransfer(direct?.destination);
  if (!route) return null;
  const { targets, requested, focusedText, directText } = route;
  const label = (person: Contact) => contacts.some(peer => peer.name === person.name && peer.id !== person.id && thread.memberIds?.includes(peer.id))
    ? `${person.name} @${person.handle}` : person.name;
  const names = (people: Contact[]) => new Intl.ListFormat(locale, { style: "short" }).format(people.map(label));
  const notice = [
    t(thread.publishedGroupAgentIds ? "composer.audience.shared" : "composer.audience.group"),
    route.invalid ? t("composer.audience.invalid") :
      route.unsupported || (thread.publishedGroupAgentIds && draft.hasFiles) ? t("composer.audience.fileBlocked") :
      route.blocked ? t("composer.audience.blocked") :
      targets.length > 2 ? t("composer.audience.count", { count: targets.length }) :
      targets.length ? t("composer.audience.expected", { names: names(targets) }) : t("composer.audience.none"),
    route.unknown && t("composer.audience.unknown"),
    route.paused.length > 0 && t("composer.audience.paused", { names: names(route.paused) }),
    route.skipped.length > 0 && t("composer.audience.unavailable", { names: names(route.skipped) }),
    draft.hasFiles && draft.accountText === undefined && targets.length > 0 && t("composer.groupFiles"),
  ].filter(Boolean).join(" · ");
  const transfer = stage && directText ? () => stage(directText) : undefined;
  return <div className="im-group-audience" data-testid="im-group-audience">
    <span role="status" aria-atomic="true">{notice}</span>
    {targets.length > 2 && <details>
      <summary data-testid="im-group-targets">{t("composer.audience.list")}</summary>
      <div tabIndex={0}>{names(targets)}</div>
    </details>}
    {requested && focusedText && <button type="button" className="im-text-button" disabled={disabled}
      data-testid="im-group-focus-agent" onClick={() => change(focusedText)}>
      {t("composer.audience.focus", { name: label(requested) })}
    </button>}
    {direct && requested && <button type="button" className="im-text-button" disabled={disabled}
      data-testid="im-group-private" onClick={transfer ?? direct.open}
      aria-label={t(transfer ? "composer.audience.transfer" : "composer.audience.open", { name: label(requested) })}>
      {t(transfer ? "composer.audience.preview" : "composer.audience.private")}
    </button>}
  </div>;
}
