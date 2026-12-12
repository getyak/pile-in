import { t, type MessageId } from "@agentstudio/i18n";
import { defaultAgentAvatar } from '../server/agent-avatar.mjs';
import { portraitColors, robotPortrait } from '../server/agent-card-portrait.mjs';
import type { AgentAvatar, AvatarActivity } from './types';

/** The persona each palette suggests; the wording lives in the catalogs. */
const paletteLabelIds = {
  blue: 'contacts.avatar.research',
  violet: 'agentprofile.avatar.paletteCreating',
  orange: 'agentprofile.avatar.paletteDoing',
  teal: 'agentprofile.avatar.paletteTeamwork',
  rose: 'agentprofile.avatar.paletteTalking',
} as const satisfies Record<string, MessageId>;
export const avatarPalettes = {
  blue: { get label() { return t(paletteLabelIds.blue); }, color: portraitColors.blue, soft: '#eaf1fc' },
  violet: { get label() { return t(paletteLabelIds.violet); }, color: portraitColors.violet, soft: '#f1ebf9' },
  orange: { get label() { return t(paletteLabelIds.orange); }, color: portraitColors.orange, soft: '#fcf0e3' },
  teal: { get label() { return t(paletteLabelIds.teal); }, color: portraitColors.teal, soft: '#e5f4ef' },
  rose: { get label() { return t(paletteLabelIds.rose); }, color: portraitColors.rose, soft: '#f9eaf1' },
};
/** The states the avatar shows while it works; the wording lives in the catalogs. */
const activityLabelIds = {
  idle: 'agentprofile.avatar.stateIdle',
  queued: 'webchat.status.queued',
  thinking: 'timeline.run.thinking',
  working: 'creation.state.running',
  waiting: 'contacts.presence.waiting',
  completed: 'timeline.run.completed',
  attention: 'contacts.presence.attention',
} as const satisfies Record<AvatarActivity['state'], MessageId>;
export const activityLabels: Record<AvatarActivity['state'], string> = {
  get idle() { return t(activityLabelIds.idle); },
  get queued() { return t(activityLabelIds.queued); },
  get thinking() { return t(activityLabelIds.thinking); },
  get working() { return t(activityLabelIds.working); },
  get waiting() { return t(activityLabelIds.waiting); },
  get completed() { return t(activityLabelIds.completed); },
  get attention() { return t(activityLabelIds.attention); },
};
// Bounded cache: changing a name or receiving a token never regenerates an image.
const portraits = new Map<string, string>();
export function robotAvatarUrl(config: AgentAvatar) {
  const key = JSON.stringify(config);
  const cached = portraits.get(key);
  if (cached) return cached;
  const url = robotPortrait(config).toDataUri();
  if (portraits.size >= 256) portraits.delete(portraits.keys().next().value!);
  portraits.set(key, url);
  return url;
}
export { defaultAgentAvatar };

let visibilityObserver: IntersectionObserver | undefined;
export function observeAvatar(node: HTMLSpanElement | null) {
  if (!node || typeof IntersectionObserver === 'undefined') return;
  visibilityObserver ||= new IntersectionObserver(entries => {
    for (const entry of entries) (entry.target as HTMLElement).dataset.avatarVisible = String(entry.isIntersecting);
  }, { rootMargin: '32px' });
  visibilityObserver.observe(node);
  return () => visibilityObserver?.unobserve(node);
}
