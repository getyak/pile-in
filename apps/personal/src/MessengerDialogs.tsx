import "./group-editor.css";
import { focusAfterRemoval, navigateGroupPicker } from "./group-picker-navigation";
import { AgentAvatarEditor } from "./AgentAvatarEditor";
import { defaultAgentAvatar } from "./agent-avatar";
import { useEffect, useId, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { stripControlCharacters } from "./composer-text";
import { useI18n } from "./use-i18n";
import { Check, ChevronDown, Plus, Search, Settings2, UserPlus, Users, X } from "lucide-react";
import { api, key } from "./api";
import { Modal } from "./ConversationPanels";
import { GroupAvatarEditor } from "./GroupAvatarEditor";
import { Avatar, friendPersonPortrait, groupAvatarMembers, avatarIcons, avatarLabel } from "./ContactAvatar";
import { AgentOptions } from "./AgentOptions";
import { agentDirectoryGroup, compareDirectoryContacts, contactDisplayName } from "./contact-directory.mjs";
import { suggestContactName } from "../server/contact-names.mjs";
import { KNOWN_CLI_AGENT_NAMES } from "../server/local-agent-ids.mjs";
import { canInvite, chatRoute, friendKey, friendSearchText, type DirectoryFriend } from "./friend-directory";
export { Avatar } from "./ContactAvatar";
import type { AgentAvatar, AgentConfiguration, Contact, ResponsePolicy, Thread } from "./types";

/** The availability of a contact in the active language. */
export const availabilityLabel = (availability: Contact["availability"]) => t(`contacts.availability.${availability}`);
const pickerAvailability = (contact: Contact) => contact.kind === "agent" && contact.availability === "ready"
  ? ({ ready: t("contacts.directory.ready"), offline: t("contacts.directory.offline"), setup: t("contacts.directory.setup") })[agentDirectoryGroup(contact)]
  : availabilityLabel(contact.availability);

export function ContactEditor({ contact, contacts, onDsh, initialKind = "agent", onClose, onSaved, onRefresh }: {
  onDsh?: () => void; contact?: Contact; contacts: Contact[]; initialKind?: "agent" | "human"; onClose: () => void; onRefresh: () => Promise<void>; onSaved: (contact: Contact) => Promise<void>;
}) {
  useI18n();
  const [kind] = useState(contact?.kind || initialKind);
  const backends = kind === "agent" ? contacts.filter(c => c.kind === "agent" && c.discovered) : [];
  const backendOptions = [...backends].sort(compareDirectoryContacts);
  const preferred = backendOptions.find(c => agentDirectoryGroup(c) === "ready") || backendOptions[0];
  const [backend, setBackend] = useState(JSON.stringify(contact?.binding || preferred?.binding || null));
  const selectedBackend = backends.find(c => JSON.stringify(c.binding) === backend);
  const isToolConnection = selectedBackend?.binding?.type === "connection" && selectedBackend.connectionType === "mcp";
  const [chatBackend, setChatBackend] = useState(contact?.chatBackend ? JSON.stringify(contact.chatBackend) : "");
  const chatBackends = backendOptions.filter(c => c.binding?.type === "local" && ["ready", "configuration_required"].includes(c.availability));
  const selectedChatBackend = backends.find(c => c.binding?.type === "local" && JSON.stringify(c.binding) === chatBackend);
  const effectiveBackend = isToolConnection ? selectedChatBackend : selectedBackend;
  const [name, setName] = useState(contact?.name || preferred?.name || "");
  const initialName = useRef(contact?.name);
  const serviceName = contact?.avatarService ? { grokbot: "Grok Bot", muse: "Muse", dots: "ChatGPT Dots", cue: "Cue", openclaw: "OpenClaw", hermes: "Hermes Agent" }[contact.avatarService] : null;
  const suggestedName = contact?.sourceName ? suggestContactName(contact.sourceName, serviceName || t(contact.connectionType === "mcp" ? "contacts.source.tool" : "contacts.source.personal"), contact.handle) : "";
  const [handle, setHandle] = useState(contact?.handle || `${kind === "agent" ? "agent" : "person"}-${key().slice(0, 6)}`);
  const [description, setDescription] = useState(contact?.description || "");
  const [instructions, setInstructions] = useState(contact?.instructions || "");
  const [color, setColor] = useState(contact?.color || "blue");
  const [avatar, setAvatar] = useState<AgentAvatar | null>(() => kind === "human" ? null : contact ? contact.avatar === undefined ? (!contact.discovered && (!contact.icon || contact.icon === "auto") && !contact.avatarDataUrl && !contact.avatarService ? defaultAgentAvatar(contact) : null) : contact.avatar : defaultAgentAvatar({ id: key() }));
  const [icon, setIcon] = useState(contact?.icon || "auto");
  const initialAppearance = useRef({ color, avatar, icon, followsDevice: contact?.followsDeviceAvatar });
  const [configuration, setConfiguration] = useState<AgentConfiguration>(contact?.configuration || { modelMode: "follow", thinking: "follow" });
  const [refreshing, setRefreshing] = useState(false);
  const [identityNotice, setIdentityNotice] = useState("");
  const extractIdentity = async () => {
    setRefreshing(true); setError("");
    try {
      const result = await api<{ instructions: string; sources: string[]; truncated: boolean }>("/integrations/local/pi/identity", {});
      if (result.instructions) { setInstructions(result.instructions); setIdentityNotice(t("contacts.editor.identityRead", { sources: result.sources.join("、"), truncated: result.truncated ? t("contacts.editor.identityTruncated") : "" })); }
      else setIdentityNotice(t("contacts.editor.identityNotFound"));
    } catch (e) { setError(e instanceof Error ? e.message : t("contacts.editor.extractFailed")); }
    finally { setRefreshing(false); }
  };
  const refreshProfile = async () => { setRefreshing(true); setError(""); try { await api("/integrations/refresh", {}); await onRefresh(); } catch (e) { setError(e instanceof Error ? e.message : t("contacts.editor.refreshFailed")); } finally { setRefreshing(false); } };
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const pending = useRef<{ signature: string; clientId: string } | null>(null);
  const submit = async () => {
    setBusy(true); setError("");
    try {
      const initial = initialAppearance.current;
      const appearance = initial.followsDevice && color === initial.color && icon === initial.icon && avatar === initial.avatar
        ? {} : { color, icon, avatar: kind === "agent" ? avatar : null };
      const nameChange = !contact || name.trim() !== initialName.current?.trim() ? { name } : {};
      const fields = { kind, ...nameChange, handle, description, instructions, ...appearance, ...(kind === "agent" ? { configuration, chatBackend: isToolConnection && chatBackend ? JSON.parse(chatBackend) : null } : {}), binding: kind === "agent" ? JSON.parse(backend) : null, ...(contact ? { version: contact.version } : {}) };
      const signature = JSON.stringify(fields);
      if (pending.current?.signature !== signature) pending.current = { signature, clientId: key() };
      const saved = await api<Contact>(contact ? `/contacts/${contact.id}` : "/contacts", { ...fields, clientId: pending.current.clientId });
      await onSaved(saved);
    } catch (e) { setError(e instanceof Error ? e.message : t("contacts.editor.saveFailed")); }
    finally { setBusy(false); }
  };
  return <Modal title={t(contact ? kind === "agent" ? "messenger.contact.agentSettings" : "contacts.editor.titleEdit" : kind === "agent" ? "contacts.editor.titleAgent" : "contacts.editor.titleHuman")} className="im-dialog" onClose={onClose}>
    <form className="im-form" onSubmit={event => { event.preventDefault(); void submit(); }} data-testid="im-contact-editor" onInvalid={event => { let ancestor: HTMLElement | null = event.target as HTMLElement; while (ancestor && ancestor !== event.currentTarget) { if (ancestor instanceof HTMLDetailsElement) ancestor.open = true; ancestor = ancestor.parentElement; } }}>
      {kind === "agent" && <>
        <label>{t("contacts.editor.backend")}<select value={backend} disabled={contact?.discovered || refreshing} onChange={e => { const next = backends.find(c => JSON.stringify(c.binding) === e.target.value); if (!contact && name === selectedBackend?.name) setName(next?.name || ""); setBackend(e.target.value); setChatBackend(""); setConfiguration({ modelMode: "follow", thinking: "follow" }); }} data-testid="im-contact-backend">
          {!backends.length && <option value="null">{t("contacts.editor.backendEmpty")}</option>}
          {backend !== "null" && !selectedBackend && <option value={backend} disabled>{t("contacts.editor.backendMissing")}{t("contacts.editor.unavailableSuffix")}</option>}
          {backendOptions.map(c => <option key={c.id} value={JSON.stringify(c.binding)}>{contactDisplayName(c)} · {pickerAvailability(c)}</option>)}
        </select></label>
        {contact?.systemRole === "guide" && onDsh && <button type="button" className="im-text-button" data-testid="bot-model-dsh"
          disabled={busy || refreshing} onClick={onDsh}>{t("agentprofile.bot.dsh")}</button>}
        {isToolConnection && <>
          <label>{t("contacts.editor.chatBackend")}<select value={chatBackend} disabled={refreshing || busy} data-testid="im-contact-chat-backend" onChange={event => { setChatBackend(event.target.value); setConfiguration({ modelMode: "follow", thinking: "follow" }); }}><option value="">{t("contacts.editor.chatBackendPlaceholder")}</option>{chatBackend && !chatBackends.some(c => JSON.stringify(c.binding) === chatBackend) && <option value={chatBackend} disabled>{selectedChatBackend ? contactDisplayName(selectedChatBackend) : t("contacts.editor.chatBackendMissing")}{t("contacts.editor.unavailableSuffix")}</option>}{chatBackends.map(c => <option key={c.id} value={JSON.stringify(c.binding)}>{contactDisplayName(c)} · {pickerAvailability(c)}</option>)}</select></label>
          <p className="im-field-hint" data-testid="im-contact-chat-backend-hint">{chatBackend ? t("contacts.editor.chatBackendHintChosen") : t("contacts.editor.chatBackendHintEmpty")}</p>
        </>}
      </>}
      {kind === "agent" && (!isToolConnection || selectedChatBackend) && <AgentOptions profile={effectiveBackend?.profile} value={configuration} onChange={setConfiguration} refreshing={refreshing} onRefresh={() => void refreshProfile()} />}
      <div className="im-identity-preview"><Avatar contact={{ systemRole: contact?.systemRole, name: name || "A", color, kind, icon, avatar, binding: selectedBackend?.binding || null, avatarAgent: selectedBackend?.avatarAgent, avatarService: selectedBackend?.avatarService, avatarDataUrl: selectedBackend?.avatarDataUrl }} size="large" /><span>{name || t(kind === "agent" ? "nav.agents" : "contacts.editor.newContact")}<small>@{handle}</small></span></div>
      <label>{t("contacts.editor.displayName")}<input autoFocus required maxLength={80} value={name} onChange={e => setName(e.target.value)} data-testid="im-contact-name" /></label>
      {contact?.sourceName && <details className="im-contact-source" data-testid="im-contact-name-source"><summary>{t("contacts.editor.sourceName")}</summary><p>{contact.sourceName}</p>{suggestedName !== name && <button type="button" className="im-text-button" data-testid="im-contact-name-suggestion" onClick={() => setName(suggestedName)}>{t("contacts.editor.useSuggested", { name: suggestedName })}</button>}</details>}
      {kind === "agent" && <>
        <label>{t(contact?.binding?.type === "local" ? "contacts.editor.identityLocal" : "contacts.editor.identityRemote")}<textarea rows={4} maxLength={3000} disabled={refreshing} placeholder={t("contacts.editor.identityPlaceholder")} value={instructions} onChange={e => setInstructions(e.target.value)} data-testid="im-contact-instructions" /></label>
        <p className="im-field-hint">{t(contact?.binding?.type === "local" ? "contacts.editor.identityLocalHint" : "contacts.editor.identityRemoteHint")}</p>
      </>}
      <details className="im-contact-disclosure"><summary data-testid="im-contact-appearance">{t("contacts.editor.appearance")}</summary><div className="im-contact-disclosure-body">
      {kind === "agent" && <>
        <div className="im-segment" aria-label={t("contacts.editor.avatarSource")}>
          <button type="button" aria-pressed={Boolean(avatar) && icon === "auto"} data-testid="im-avatar-mode-robot" onClick={() => { setIcon("auto"); setAvatar(avatar || defaultAgentAvatar({ id: contact?.id || handle, name, description, color })); }}>{t("contacts.editor.avatarModeRobot")}</button>
          <button type="button" aria-pressed={!avatar && icon === "auto"} data-testid="im-avatar-mode-provider" onClick={() => { setIcon("auto"); setAvatar(null); }}>{t("contacts.editor.avatarModeProvider")}</button>
        </div>
        {avatar && icon === "auto" && <AgentAvatarEditor name={name} value={avatar} onChange={next => { setAvatar(next); setColor(next.palette); }} />}
      </>}
      {(!avatar || kind === "human") && <div className="im-avatar-picker" aria-label={t("contacts.editor.avatarIcon")}>{Object.entries(avatarIcons).map(([id, Icon]) => <button key={id} type="button" aria-label={avatarLabel(id as keyof typeof avatarIcons)} title={avatarLabel(id as keyof typeof avatarIcons)} aria-pressed={icon === id} data-testid={`im-avatar-icon-${id}`} onClick={() => { setIcon(id); setAvatar(null); }}>{id === "auto" ? <Avatar contact={{ name: name || "A", color, kind, binding: selectedBackend?.binding || null, avatarService: selectedBackend?.avatarService, avatarDataUrl: selectedBackend?.avatarDataUrl }} size="small" /> : <Icon size={20} />}</button>)}</div>}
      {(!avatar || kind === "human") && !(contact?.followsDeviceAvatar && icon === "auto") && <div className="im-colors" aria-label={t("contacts.editor.avatarColor")}>{(["blue", "violet", "teal", "orange", "rose"] as const).map(c => <button className={`im-color ${c}`} type="button" key={c} aria-label={t("contacts.avatarColorOf", { color: t(`contacts.color.${c}`) })} aria-pressed={color === c} onClick={() => setColor(c)}>{color === c && <Check size={15} />}</button>)}</div>}
      </div></details>
      <details className="im-contact-disclosure"><summary data-testid="im-contact-advanced">{t("contacts.editor.moreInfo")}</summary><div className="im-contact-disclosure-body">
      <label>{t("contacts.editor.handle")}<span className="im-field-hint">{t("contacts.editor.handleHint", { handle })}</span><input required pattern="[a-z](?:[a-z0-9_]|-){1,31}" maxLength={32} value={handle} onChange={e => setHandle(e.target.value.toLowerCase())} data-testid="im-contact-handle" /></label>
      <label>{t("contacts.editor.description")}<input maxLength={300} placeholder={t("contacts.editor.descriptionPlaceholder")} value={description} onChange={e => setDescription(e.target.value)} data-testid="im-contact-description" /></label>
      {kind === "agent" && <>
        {effectiveBackend?.binding?.type === "local" && effectiveBackend.binding.localAgentId === "pi" && <div className="im-identity-import"><button type="button" className="im-text-button" disabled={refreshing || Boolean(instructions.trim())} data-testid="im-extract-identity" onClick={() => void extractIdentity()}>{t("contacts.editor.extractIdentity")}</button><p className="im-field-hint">{identityNotice || t("contacts.editor.extractIdentityHint")}</p></div>}
      </>}
      </div></details>
      {kind === "human" && <p className="im-callout">{t("contacts.editor.humanCallout")}</p>}
      {error && <p role="alert" className="im-error">{error}</p>}
      <button type="submit" className="im-primary" disabled={busy || refreshing || (kind === "agent" && backend === "null")} data-testid="im-contact-save">{busy ? t("contacts.saving") : contact ? t("contacts.saveChanges") : t(kind === "agent" ? "profile.agents.add" : "localagents.action.saveLocalContact")}</button>
    </form>
  </Modal>;
}

const contactSource = (contact: Contact) => {
  if (contact.kind === "human") return contact.externalGuest ? t("contacts.source.guest") : t("contacts.source.local");
  if (contact.providerName && contact.providerName !== contact.name) return contact.providerName;
  if (contact.binding?.type === "local") return ({ ...KNOWN_CLI_AGENT_NAMES, "acp_gemini": "Gemini CLI", "acp_antigravity-acp": "Google Antigravity", hermes: "Hermes" } as Record<string, string>)[contact.binding.localAgentId] || t("contacts.source.acp");
  return contact.avatarService ? { grokbot: "Grok Bot", muse: "Muse", dots: "ChatGPT Dots", cue: "Cue", openclaw: "OpenClaw", hermes: "Hermes Agent" }[contact.avatarService] : contact.connectionType === "mcp" ? t("contacts.source.tool") : t("contacts.source.connected");
};

// Leave room for both names and the localized suffix within the 80-unit title limit.
function shortGroupNamePart(name: string) {
  if (name.length <= 30) return name;
  let prefix = "";
  for (const { segment } of new Intl.Segmenter().segment(name)) {
    if (prefix.length + segment.length > 29) break;
    prefix += segment;
  }
  return prefix.trimEnd() + "…";
}

function suggestedGroupTitle(members: string[], contacts: Contact[], recipients: DirectoryFriend[]) {
  // Invitations include the title. Never copy private aliases or local-only contacts into it.
  const names = recipients.length ? recipients.map(friend => friend.originalName) : members.map(id => {
    const contact = contacts.find(person => person.id === id);
    return contact ? contactDisplayName(contact) : "";
  });
  const [first, second] = [...new Set(names.map(name => stripControlCharacters(name).replace(/\s+/gu, " ").trim()).filter(Boolean))]
    .slice(0, 2).map(shortGroupNamePart);
  if (!first) return t("approvals.thread.group");
  if (!second || first === second) return t("contacts.group.nameWithOthers", { first });
  return t(members.length + recipients.length > 2 ? "contacts.group.nameForMany" : "contacts.group.nameForTwo", { first, second });
}

export function GroupEditor({ thread, latestThread, contacts, initialMembers = [], friends, onStartFriends, onInviteFriend, onClose, onSaved, onOpenProfile }: {
  thread?: Thread; contacts: Contact[]; initialMembers?: string[]; onClose: () => void; onSaved: (thread: Thread, recipients: DirectoryFriend[]) => Promise<void>; onOpenProfile?: (contact: Contact) => void;
  latestThread?: Thread; friends: DirectoryFriend[]; onInviteFriend: (friend: DirectoryFriend) => void;
  onStartFriends: (friends: DirectoryFriend[], title: string, clientId: string) => Promise<void>;
}) {
  useI18n();
  const [baseThread, setBaseThread] = useState(thread);
  const [title, setTitle] = useState(thread?.title || "");
  const [members, setMembers] = useState(() => [...new Set((thread?.memberIds || initialMembers).filter(id => id !== "self"))]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"all" | "agent" | "human">("all");
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [searchCollapsed, setSearchCollapsed] = useState(false);
  const unavailableId = useId();
  const [silence, setSilence] = useState(thread?.allowSilence === undefined || thread.allowSilence === null ? "inherit" : thread.allowSilence ? "allow" : "require");
  const [responsePolicies, setPolicies] = useState<Record<string, ResponsePolicy>>(thread?.responsePolicies || {});
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const request = useRef<{ signature: string; clientId: string } | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => { searchInput.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (!baseThread || latestThread?.id !== baseThread.id ||
        latestThread.version === undefined || latestThread.version <= (baseThread.version ?? 0)) return;
    const guestIds = new Set(contacts.filter(contact => contact.externalGuest).map(contact => contact.id));
    const localSettings = (value: Thread) => JSON.stringify([
      value.title, value.allowSilence, value.groupAvatar, value.responsePolicies, value.memberIds?.filter(id => !guestIds.has(id)),
    ]);
    if (localSettings(baseThread) !== localSettings(latestThread)) return;
    const oldMembers = new Set(baseThread.memberIds);
    const newMembers = new Set(latestThread.memberIds);
    setMembers(current => [
      ...current.filter(id => !guestIds.has(id) || newMembers.has(id)),
      ...[...newMembers].filter(id => guestIds.has(id) && !oldMembers.has(id)),
    ]);
    setBaseThread(latestThread);
  }, [baseThread, contacts, latestThread]);
  const [picked, setPicked] = useState<DirectoryFriend[]>([]);
  const inviteFriends = thread ? friends.filter(canInvite) : friends;
  const available = new Map(inviteFriends.map(friend => [friendKey(friend), friend]));
  const pickedKeys = new Set(picked.map(friendKey));
  const recipients = picked.map(friend => available.get(friendKey(friend)) ?? friend);
  const stale = recipients.some(friend => !available.has(friendKey(friend)));
  const count = members.length + recipients.length;
  const route = chatRoute(members.length, recipients);
  const pair = !thread && count < 2 && route !== "friends" && route !== "encrypted";
  const review = route === "review";
  const local = route === "local" || review;
  const limit = route === "friends" ? 7 : route === "encrypted" ? 30 : review ? 10 : undefined;
  const issue = stale ? t("messenger.error.friend.relationshipChanged")
    : route === "directOnly" ? t("contacts.group.onlyDirect")
    : limit && recipients.length > limit ? t("contacts.group.inviteLimit", { count: limit }) : "";
  const suggestedTitle = thread || pair ? "" : suggestedGroupTitle(members, contacts, recipients);
  const groupTitle = title.trim() || suggestedTitle;
  const invalid = !!issue || (!count && thread?.memberIds?.length !== 1) || (!pair && !groupTitle);
  const removeFriend = (id: string) => setPicked(previous => previous.filter(item => friendKey(item) !== id));
  const friendCopy = (friend: DirectoryFriend) => <>
    <Avatar contact={friendPersonPortrait(friend.id, friend.name)} size="small" />
    <span className="im-picker-contact-copy"><strong dir="auto">{friend.name}</strong>
      <small title={friend.id}>{friend.id}</small>
      {!canInvite(friend) && <small className="im-picker-status">{t("contacts.group.directOnly")}</small>}
    </span>
  </>;
  const directory = contacts.filter(contact => contact.id !== "self" && !contact.externalGuest).sort(compareDirectoryContacts);
  const query = search.trim().toLocaleLowerCase();
  const expanded = query ? !searchCollapsed : showUnavailable;
  const changeSearch = (value: string) => {
    setSearch(value);
    setSearchCollapsed(false);
  };
  const clearSearch = () => {
    changeSearch("");
    searchInput.current?.focus();
  };
  const matching = directory.filter(contact => (category === "all" || contact.kind === category) && [contactDisplayName(contact), contact.name, `@${contact.handle}`, contact.providerName, contact.sourceName, contactSource(contact)].join(" ").toLocaleLowerCase().includes(query));
  const matchingFriends = category === "agent" ? [] : inviteFriends.filter(friend => friendSearchText(friend).toLocaleLowerCase().includes(query));
  const agents = matching.filter(contact => contact.kind === "agent");
  const ready = agents.filter(contact => agentDirectoryGroup(contact) === "ready");
  const offline = agents.filter(contact => agentDirectoryGroup(contact) === "offline");
  const setup = agents.filter(contact => agentDirectoryGroup(contact) === "setup");
  const people = matching.filter(contact => contact.kind === "human");
  const unavailableCount = offline.length + setup.length;
  const toggleMember = (id: string, selected: boolean) => setMembers(current => selected ? current.includes(id) ? current : [...current, id] : current.filter(member => member !== id));
  const selectionHint = issue || (review ? t("contacts.group.reviewHint")
    : route === "friends" || route === "encrypted" ? t("contacts.group.inviteHint", { count: recipients.length })
    : thread ? t("contacts.group.hintThread", { count: count + 1 }) : count === 0 ? t("contacts.group.hintNone") : count === 1 ? t("contacts.group.hintOne") : t("contacts.group.hintMany", { count: count + 1 }));
  const renderChoice = (contact: Contact) => <label className="im-picker-contact" key={contact.id} data-selected={members.includes(contact.id)} data-testid={`im-picker-contact-${contact.id}`}>
    <input type="checkbox" checked={members.includes(contact.id)} data-testid={`im-member-${contact.id}`} onChange={event => toggleMember(contact.id, event.target.checked)} />
    <Avatar contact={contact} size="small" />
    <span className="im-picker-contact-copy"><strong>{contactDisplayName(contact)}</strong><small title={`${contactSource(contact)} · @${contact.handle}`}>{contactSource(contact)} · @{contact.handle}</small>{(contact.kind !== "agent" || agentDirectoryGroup(contact) !== "ready") && <small className="im-picker-status">{pickerAvailability(contact)}</small>}</span>
  </label>;
  return <Modal title={t(thread ? "contacts.group.titleManage" : "contacts.group.titlePick")} onClose={() => { if (!busy) onClose(); }} className="im-dialog im-group-dialog">
    <form className="im-group-form" data-testid="im-group-editor" aria-busy={busy} onSubmit={async event => {
      event.preventDefault(); if (busy || invalid) return;
      setBusy(true); setError("");
      try {
        if (!local) {
          const signature = JSON.stringify([route, groupTitle, ...pickedKeys]);
          if (request.current?.signature !== signature) request.current = { signature, clientId: key() };
          await onStartFriends(recipients, groupTitle, request.current.clientId);
          return;
        }
        const fields = pair ? { kind: "direct", memberIds: members } : { kind: "group", title: groupTitle,
          ...(members.length || !thread ? { memberIds: members } : {}), ...(review && { prepareInvites: true }),
          allowSilence: silence === "inherit" ? null : silence === "allow", ...(baseThread ? { version: baseThread.version, responsePolicies: Object.fromEntries(Object.entries(responsePolicies).filter(([id]) => members.includes(id))) } : {}) };
        const signature = JSON.stringify(fields);
        if (request.current?.signature !== signature) request.current = { signature, clientId: key() };
        const saved = await api<Thread>(thread ? `/chats/${thread.id}` : "/chats", { ...fields, clientId: request.current.clientId });
        await onSaved(saved, recipients);
      } catch (e) { setError(e instanceof Error ? e.message : t("contacts.group.saveFailed")); }
      finally { setBusy(false); }
    }}>
      <fieldset className="im-group-workspace" disabled={busy}>
        <section className="im-picker-directory" aria-label={t("contacts.group.directoryLabel")}
          onKeyDown={event => navigateGroupPicker(event, searchInput.current, clearSearch)}>
          <div className="im-picker-toolbar">
            <label className="im-picker-search">
              <Search size={18} aria-hidden="true" />
              <input ref={searchInput} autoFocus type="search" aria-label={t("contacts.group.searchLabel")}
                placeholder={t("contacts.group.searchPlaceholder")} value={search}
                onChange={event => changeSearch(event.target.value)} data-testid="im-group-search" />
              {search && <button type="button" aria-label={t("contacts.group.clearSearch")}
                data-testid="im-group-search-clear" onClick={clearSearch}><X size={15} /></button>}
            </label>
            <div className="im-picker-filters" role="group" aria-label={t("contacts.group.filterLabel")}>{([["all", t("contacts.group.filterAll")], ["agent", t("contacts.group.filterAgent")], ["human", t("contacts.group.filterHuman")]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={category === value} data-testid={`im-group-filter-${value}`} onClick={() => setCategory(value)}>{label}<span>{directory.filter(contact => value === "all" || contact.kind === value).length + (value === "agent" ? 0 : inviteFriends.length)}</span></button>)}</div>
          </div>
          <div className="im-picker-results" data-testid="im-group-results">
            {matchingFriends.length > 0 && <section><h3>{t("contacts.group.sectionFriends")}<span>{matchingFriends.length}</span></h3>
              {matchingFriends.map(friend => {
                const id = friendKey(friend);
                return thread ? <button type="button" key={id} className="im-picker-contact im-picker-friend"
                  data-testid="im-group-invite-friend" onClick={() => onInviteFriend(friend)}>
                  {friendCopy(friend)}
                  <span className="im-picker-invite-label"><UserPlus size={15} />{t("contacts.group.inviteToGroup")}</span>
                </button> : <label key={id} className="im-picker-contact" data-selected={pickedKeys.has(id)}>
                  <input type="checkbox" data-testid={`im-member-${friend.kind}-${friend.id}`} checked={pickedKeys.has(id)}
                    onChange={event => event.target.checked ? setPicked(previous => [...previous, friend]) : removeFriend(id)} />
                  {friendCopy(friend)}
                </label>;
              })}
            </section>}
            {people.length > 0 && <section><h3>{t("contacts.group.filterHuman")}<span>{people.length}</span></h3>{people.map(renderChoice)}</section>}
            {ready.length > 0 && <section><h3>{t("contacts.directory.ready")}<span>{ready.length}</span></h3>{ready.map(renderChoice)}</section>}
            {unavailableCount > 0 && <section className="im-picker-unavailable"><button type="button" aria-expanded={expanded} aria-controls={unavailableId} data-testid="im-group-unavailable-toggle" onClick={() => query ? setSearchCollapsed(current => !current) : setShowUnavailable(current => !current)}><span>{t("contacts.directory.offline")}<span>{unavailableCount}</span></span><ChevronDown size={15} /></button><div id={unavailableId} hidden={!expanded}><p>{t("contacts.group.unavailableHint")}</p>
              {offline.length > 0 && <section><h3>{t("contacts.group.sectionOffline")}</h3>{offline.map(renderChoice)}</section>}
              {setup.length > 0 && <section><h3>{t("contacts.directory.setup")}</h3>{setup.map(renderChoice)}</section>}
            </div></section>}
            {matching.length === 0 && matchingFriends.length === 0 && <div className="im-picker-empty" data-testid="im-group-empty"><Search size={25} strokeWidth={1.4} aria-hidden="true" /><strong>{t(query ? "contacts.group.emptySearch" : "contacts.group.empty")}</strong><p>{t(query ? "contacts.group.emptySearchHint" : "contacts.group.emptyHint")}</p>{(query || category !== "all") && <button type="button" data-testid="im-group-reset-filters" onClick={() => { clearSearch(); setCategory("all"); }}>{t("contacts.group.resetFilters")}</button>}</div>}
          </div>
        </section>
        <section className="im-picker-review" aria-label={t("contacts.group.reviewLabel")}>
          {!pair && <div className="im-picker-identity"><GroupAvatarEditor members={[...groupAvatarMembers(["self", ...members], contacts), ...recipients.map(f => friendPersonPortrait(f.id, f.name))]} /><label>{t(thread ? "contacts.group.nameLabel" : "contacts.group.optionalName")}
            <input required={!!thread} maxLength={80} placeholder={suggestedTitle || t("contacts.group.namePlaceholder")}
              title={title.trim() || suggestedTitle} value={title} onChange={event => setTitle(event.target.value)} data-testid="im-group-name" />
          </label></div>}
          <div className="im-picker-selection-heading"><h3>{t("contacts.group.reviewLabel")}<span data-testid="im-group-selection-count" role="status" aria-live="polite">{count}</span></h3><small>{t("contacts.group.excludingYou")}</small></div>
          <div className="im-picker-selected" data-testid="im-group-selected">
            <div className="im-picker-selected-row im-picker-self">{contacts.find(contact => contact.id === "self") ? <Avatar contact={contacts.find(contact => contact.id === "self")} size="small" /> : <span className="im-picker-owner-icon"><Users size={17} /></span>}<span className="im-picker-contact-copy"><strong>{t("timeline.sender.you")}</strong><small>{t("contacts.group.autoJoin")}</small></span><Check size={15} aria-hidden="true" /></div>
            {recipients.map(friend => <div className="im-picker-selected-row" key={friendKey(friend)} data-testid={`im-selected-${friend.kind}-${friend.id}`}>
              {friendCopy(friend)}
              <button type="button" className="im-picker-small-button im-picker-remove" aria-label={t("contacts.group.removeMember", { name: friend.name, handle: friend.id })}
                data-testid={`im-member-remove-${friend.kind}-${friend.id}`} onClick={event => { focusAfterRemoval(event.currentTarget, searchInput.current); removeFriend(friendKey(friend)); }}><X size={15} /></button>
            </div>)}
            {members.map(id => { const contact = contacts.find(person => person.id === id); return <div className="im-picker-selected-row" key={id} data-testid={`im-selected-${id}`}>
              {contact ? <Avatar contact={contact} size="small" /> : <span className="im-picker-owner-icon"><Users size={17} /></span>}
              <span className="im-picker-contact-copy"><strong>{contact ? contactDisplayName(contact) : t("contacts.group.missingContact")}</strong><small title={contact ? `${contactSource(contact)} · @${contact.handle}` : id}>{contact ? `${contactSource(contact)} · @${contact.handle}` : id}</small>{contact && (contact.kind !== "agent" || agentDirectoryGroup(contact) !== "ready") && <small className="im-picker-status">{pickerAvailability(contact)}</small>}</span>
              {thread && contact && !contact.externalGuest && onOpenProfile && <button type="button" className="im-picker-small-button" aria-label={t("contacts.group.viewSettings", { name: contactDisplayName(contact), handle: contact.handle })} title={t("contacts.group.contactSettings")} data-testid={`im-member-profile-${id}`} onClick={() => onOpenProfile(contact)}><Settings2 size={15} /></button>}
              <button type="button" className="im-picker-small-button im-picker-remove" aria-label={t("contacts.group.removeMember", { name: contact ? `${contactDisplayName(contact)} @${contact.handle}` : id })} title={t("contacts.group.removeMemberTitle")} data-testid={`im-member-remove-${id}`} onClick={event => { focusAfterRemoval(event.currentTarget, searchInput.current); toggleMember(id, false); }}><X size={15} /></button>
            </div>; })}
            {!thread && count === 0 && <div className="im-picker-start" data-testid="im-pair-hint"><Users size={29} strokeWidth={1.3} aria-hidden="true" /><strong>{t("contacts.group.startTitle")}</strong><p>{t("contacts.group.startHint1")}<br />{t("contacts.group.startHint2")}</p></div>}
          </div>
          {local && !pair && <details className="im-picker-settings" onToggle={event => {
            const panel = event.currentTarget;
            const review = panel.parentElement;
            if (review && panel.offsetParent === review) review.scrollTop = panel.open ? panel.offsetTop : 0;
          }}><summary data-testid="im-group-settings-toggle"><Settings2 size={15} />{t("contacts.group.settingsSummary")}<ChevronDown size={15} /></summary><div className="im-picker-settings-body">
            <label data-testid="im-group-reply-label">{t("contacts.group.replyRequirement")}<select data-testid="im-group-silence" value={silence} onChange={event => setSilence(event.target.value)}><option value="inherit">{t("contacts.group.silenceInherit")}</option><option value="allow">{t("contacts.group.silenceAllow")}</option><option value="require">{t("contacts.group.silenceRequire")}</option></select></label>
            {thread && members.map(id => { const contact = contacts.find(person => person.id === id); return contact?.kind === "agent" ? <label key={id}><span>{contactDisplayName(contact)}<small>{contactSource(contact)} · @{contact.handle}</small></span><select aria-label={t("contacts.group.policyLabel", { name: contactDisplayName(contact), handle: contact.handle })} data-testid={`im-policy-${id}`} value={responsePolicies[id] || "auto"} onChange={event => setPolicies(current => ({ ...current, [id]: event.target.value as ResponsePolicy }))}><option value="auto">{t("contacts.group.policyAuto")}</option><option value="mention">{t("contacts.group.policyMention")}</option><option value="always">{t("contacts.group.policyAlways")}</option><option value="manual">{t("contacts.group.policyManual")}</option></select></label> : null; })}
            <p>{t("contacts.group.settingsNote")}</p>
          </div></details>}
        </section>
      </fieldset>
      <footer className="im-picker-footer">
        {error && <p role="alert" className="im-error" data-testid="im-group-error">{error}</p>}
        <p data-testid="im-group-selection-hint">{selectionHint}{!issue && thread && !groupTitle && <span>{t("contacts.group.nameThenSave")}</span>}</p>
        <div><button type="button" className="im-secondary" disabled={busy} data-testid="im-group-cancel" onClick={onClose}>{t("common.cancel")}</button><button type="submit" className="im-primary" disabled={busy || invalid} data-testid="im-group-save">{busy ? t("contacts.saving") : thread ? t("contacts.saveChanges") : pair ? t("contacts.group.startChat") : review ? t("contacts.group.createReview") : !local ? t("friends.groups.createAndInvite") : <><Plus size={16} />{t("contacts.group.createGroup")}</>}</button></div>
      </footer>
    </form>
  </Modal>;
}
