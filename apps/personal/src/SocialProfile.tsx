import { contactPresenceBadge } from "./contact-presence";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowUpRight, Bot, MessageCircle, UserPlus } from "lucide-react";
import { Avatar, friendPersonPortrait } from "./ContactAvatar";
import { friendShareUrl, readFriendShareUrl } from "./friend-share-links";
import { sharedAgentPortrait, type SharedAgentCard } from "./SharedAgentProfile";
import "./social-profile.css";
import "./profile-cards.css";

export type Person = { code: string; name: string };
type Presence = "hidden" | "online" | "busy";
type ShowcaseAgent = {
  id?: string;
  name: string;
  description: string;
  sample: string;
  cardToken?: string;
  portrait?: SharedAgentCard["profile"];
};
export type SocialContact = { person: Person; following: boolean; followsYou: boolean; canMessage: boolean; lastMessageAt?: number };
export type SocialProfile = SocialContact & {
  bio: string;
  counts: { following: number; followers: number };
  agents: ShowcaseAgent[];
  presence?: Exclude<Presence, "hidden">;
  presenceExpiresInMs?: number;
  presencePreference?: Presence;
  friendAgents?: string[];
  options?: { id: string; name: string }[];
};
export type SocialProfileInput = {
  name?: string;
  bio: string;
  presence: Presence;
  agents: { id: string; description: string; sample: string; cardToken?: string }[];
};

export function ProfileStats({ counts }: { counts: SocialProfile["counts"] }) {
  useI18n();
  return <dl className="social-stats" data-testid="friends-profile-stats">
    <div><dt>{t("social.stats.following")}</dt><dd data-testid="friends-following-count">{counts.following}</dd></div>
    <div><dt>{t("social.stats.followers")}</dt><dd data-testid="friends-follower-count">{counts.followers}</dd></div>
  </dl>;
}

export function ProfileActions({ profile, busy, showFollow = true, onFollow, onMessage }: {
  profile: Pick<SocialContact, "canMessage" | "following" | "followsYou">; busy?: boolean; showFollow?: boolean;
  onFollow: (following: boolean) => void; onMessage: () => void;
}) {
  useI18n();
  if (!showFollow && !profile.canMessage) return null;
  return <div className="friends-actions">
    {profile.canMessage && <button type="button" className="friends-button primary" data-testid="friends-social-message" onClick={onMessage}>
      <MessageCircle size={15} aria-hidden="true" />{t("social.actions.message")}
    </button>}
    {showFollow && <button type="button" className={`friends-button social-follow${profile.following || profile.canMessage ? "" : " primary"}`}
      data-testid="friends-follow" disabled={busy} onClick={() => onFollow(!profile.following)}>
      {!profile.following && <UserPlus size={15} aria-hidden="true" />}
      {t(profile.following ? "social.actions.unfollow" : profile.followsYou ? "social.actions.followBack" : "social.actions.follow")}
    </button>}
  </div>;
}

type SocialProfileCardSource = { profile: SocialProfile; peer?: never } | {
  profile?: SocialProfile;
  peer: { person: Person };
};

export function SocialProfileCard({ profile, origin, actions, labels, peer, rosters, preview = false }: SocialProfileCardSource & {
  origin: string; actions?: ReactNode; labels?: ReactNode; rosters?: ReactNode; preview?: boolean;
}) {
  useI18n();
  const person = peer ? profile?.person ?? peer.person : profile.person;
  const { bio, presence, agents } = profile ?? {};
  const badge = contactPresenceBadge(presence === "busy" ? "online" : presence);
  const [expiredProfile, setExpiredProfile] = useState<SocialProfile>();
  useEffect(() => {
    if (!profile?.presence) return;
    const remaining = Math.min(45_000, profile.presenceExpiresInMs ?? 45_000);
    const expiresAt = performance.now() + remaining;
    const expire = () => setExpiredProfile(profile);
    const recheck = () => { if (performance.now() >= expiresAt) expire(); };
    const timer = window.setTimeout(expire, remaining);
    document.addEventListener("visibilitychange", recheck);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", recheck); };
  }, [profile]);
  const presenceIndicator = badge && profile !== expiredProfile &&
    <small className="social-presence" data-presence={badge.state} data-testid="friends-profile-presence">{badge.label}</small>;
  const actionGroup = actions && <div className="social-profile-actions">{actions}</div>;
  return <article className={`social-profile profile-card-surface${peer ? " social-profile-peer" : ""}`} data-testid="friends-social-profile">
    <header className={`social-profile-header${peer ? "" : " profile-card-header"}`}>
      <span className="social-person-avatar" aria-hidden="true"><Avatar contact={friendPersonPortrait(person.code, person.name)} size="large" /></span>
      <div className="social-person-copy">
        <h2>{person.name}</h2>
        {bio && <p>{bio}</p>}
        {presenceIndicator}
        {!peer && profile && <ProfileStats counts={profile.counts} />}
        {labels}
      </div>
      {peer && actionGroup}
    </header>
    {!peer && actionGroup}
    {rosters}
    {!!agents?.length && <section className="social-showcase" aria-label={t("social.card.showcase")}>
      <h3>{t("social.card.showcase")}</h3>
      {agents?.map((agent, index) => {
        const url = agent.cardToken && friendShareUrl(origin, { kind: "card", token: agent.cardToken });
        return <article className={`social-agent${!peer && index === 0 ? " social-agent-featured" : ""}`} key={agent.id ?? index} data-testid="friends-profile-featured-agent">
          <div className="social-agent-body">
            {agent.portrait ? <Avatar size={peer ? "small" : "large"} contact={sharedAgentPortrait({
              name: agent.name, profile: agent.portrait,
            })} /> : <span aria-hidden="true" className="social-agent-avatar"><Bot size={peer ? 18 : 24} strokeWidth={1.55} /></span>}
            <div><h4>{agent.name}</h4>{agent.description && <p>{agent.description}</p>}</div>
          </div>
          {agent.sample && (peer ? <details className="social-agent-sample-disclosure">
            <summary>{t("social.card.sample")}</summary><blockquote>{agent.sample}</blockquote>
          </details> : <figure className="social-agent-sample"><figcaption>{t("social.card.sample")}</figcaption><blockquote>{agent.sample}</blockquote></figure>)}
          {url && (preview ? <button type="button" className="friends-button" disabled>{t("social.card.requestChat")}</button> : <a className="friends-button" href={url} target="_blank" rel="noopener noreferrer"
            aria-label={peer ? t("social.card.requestChatWith", { name: agent.name }) : undefined} data-testid="friends-profile-agent-link">
            {t("social.card.requestChat")}<ArrowUpRight size={15} aria-hidden="true" />
          </a>)}
        </article>;
      })}
    </section>}
  </article>;
}

export function SocialProfileEditor({ profile, origin, busy, allowNameEdit, onSave, onCancel }: {
  profile: SocialProfile; origin: string; busy: boolean; allowNameEdit?: boolean;
  onSave: (input: SocialProfileInput) => Promise<unknown>; onCancel: () => void;
}) {
  useI18n();
  const options = profile.options ?? [];
  const [name, setName] = useState<string>();
  // The service replaces the entire card. Keep only explicit edits while a previous save settles.
  const [editedBio, setBio] = useState<string>();
  const [editedPresence, setPresence] = useState<Presence>();
  const bio = editedBio ?? profile.bio;
  const presence = editedPresence ?? profile.presencePreference ?? "hidden";
  const published = profile.agents.flatMap(agent => agent.id ? [{
    id: agent.id, description: agent.description, sample: agent.sample,
    link: agent.cardToken ? friendShareUrl(origin, { kind: "card", token: agent.cardToken }) : "",
  }] : []);
  const [editedAgents, setFeatured] = useState<typeof published>();
  const featured = editedAgents ?? published;
  const [error, setError] = useState("");
  const choices = options.filter(option => !featured.some(agent => agent.id === option.id))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
  const update = (id: string, change: Partial<{ description: string; sample: string; link: string }>) =>
    setFeatured(featured.map(agent => agent.id === id ? { ...agent, ...change } : agent));
  const [submitting, setSubmitting] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || submitting) return;
    const displayName = name?.trim();
    if (allowNameEdit && displayName === "") { setError(t("social.editor.nameRequired")); return; }
    const agents: SocialProfileInput["agents"] = [];
    for (const { link, ...agent } of featured) {
      const target = link.trim() && readFriendShareUrl(link.trim(), origin);
      if (link.trim() && (!target || target.kind !== "card" || target.handoff)) {
        setError(t("social.editor.linkInvalid"));
        return;
      }
      agents.push({ ...agent, ...(target && target.kind === "card" && { cardToken: target.token }) });
    }
    setError("");
    setSubmitting(true);
    try {
      await onSave({ bio, presence, agents, ...(allowNameEdit && displayName && displayName !== profile.person.name && { name: displayName }) });
    } finally {
      setSubmitting(false);
    }
  };
  return <form className="social-editor" aria-busy={submitting} onSubmit={save} data-testid="friends-profile-editor">
    {allowNameEdit && <label className="friends-field">{t("social.editor.nickname")}<input disabled={submitting} value={name ?? profile.person.name} maxLength={64} required
      autoComplete="nickname" onChange={event => setName(event.target.value)} data-testid="friends-profile-name" /></label>}
    <label className="friends-field">{t("social.editor.bio")}<textarea disabled={submitting} rows={2} maxLength={160} value={bio}
      onChange={event => setBio(event.target.value)} data-testid="friends-profile-bio" /></label>
    <label className="friends-field">{t("social.editor.presence")}<select disabled={submitting} value={presence}
      onChange={event => setPresence(event.target.value as Presence)} data-testid="friends-profile-presence-choice">
      <option value="hidden">{t("social.editor.presenceHidden")}</option><option value="online">{t("social.editor.presenceOnline")}</option><option value="busy">{t("social.editor.presenceBusy")}</option>
    </select></label>
    <small>{t("social.editor.visibleNote")}</small>
    {featured.map((agent, index) => <fieldset disabled={busy || submitting} key={agent.id} className="social-editor-agent">
      <legend>{options.find(option => option.id === agent.id)?.name}{index === 0 && t("social.editor.featured")}</legend>
      <label className="friends-field">{t("social.editor.description")}<input maxLength={120} value={agent.description}
        onChange={event => update(agent.id, { description: event.target.value })} data-testid="friends-featured-description" /></label>
      <label className="friends-field">{t("social.card.sample")}<textarea rows={3} maxLength={400} value={agent.sample}
        onChange={event => update(agent.id, { sample: event.target.value })} data-testid="friends-featured-sample" /></label>
      <label className="friends-field">{t("social.editor.link")}<input type="url" value={agent.link}
        onChange={event => update(agent.id, { link: event.target.value })} data-testid="friends-featured-link" /></label>
      <div className="friends-actions">
        {index > 0 && <button type="button" className="friends-text" onClick={() =>
          setFeatured([agent, ...featured.filter(item => item.id !== agent.id)])}>{t("social.editor.setFeatured")}</button>}
        <button type="button" className="friends-text" data-testid="friends-featured-remove" onClick={() => setFeatured(featured.filter(item => item.id !== agent.id))}>{t("social.editor.remove")}</button>
      </div>
    </fieldset>)}
    {featured.length < 3 && (choices.length ? <label className="friends-field">{t("social.editor.addFeatured")}
      <select disabled={busy || submitting} value="" data-testid="friends-featured-add" onChange={event => {
        if (event.target.value) {
          const id = event.target.value;
          setFeatured([...featured, { id, description: "", sample: "", link: "" }]);
        }
      }}><option value="">{t("social.editor.chooseAgent")}</option>{choices.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select>
    </label> : !featured.length && <small>{t("social.editor.noAgents")}</small>)}
    {error && <p role="alert" className="friends-error">{error}</p>}
    <div className="friends-actions">
      <button type="submit" className="friends-button primary" disabled={busy} data-testid="friends-profile-save">{t("social.editor.save")}</button>
      <button type="button" className="friends-button" onClick={onCancel} disabled={busy}>{t("common.cancel")}</button>
    </div>
  </form>;
}
