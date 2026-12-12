import { t, type MessageId } from '@agentstudio/i18n';
import type { Contact, Thread } from './types';
export type GroupArtifact = { id: string; title: string; kind: 'note' | 'poll' | 'quiz'; revisionId: string; hash: string; text: string; createdBy: string; myChoice?: string | null; choices?: { id: string; label: string; votes: string[] }[] };
export type GroupArtifactAction = { action: 'create' | 'edit' | 'act'; clientId: string; kind?: string; title?: string; text?: string; choices?: string[]; artifactId?: string; revisionId?: string; hash?: string; choiceId?: string };
export type GroupSnapshot = { id: string; threadId: string; title: string; brief: string; hostName: string; expiresAt: string; closed: boolean; version: number; remainingTurns: number;
  uncertainRuns?: { id: string; status: string }[]; migrationWarnings?: { id: string; text: string }[];
  legacyJobs?: { id: string; roomId: string; status: string }[];
  share: { id: string; state: 'draft' | 'published'; version: number; invitationVersion?: number; maxGuests: number; maxTurns: number; agents: { contactId: string; persona: string }[] } | null;
  roster: (Omit<Contact, 'presence' | 'execution'> & { membership: string; presence: string; execution: string | null })[];
  contacts: Contact[]; me: { id: string }; thread: Thread; artifacts: GroupArtifact[] };
export type GroupRules = { id: string; version: number; createGroups: boolean; externalInvites: 'review' | 'auto_new_group' | 'disabled'; maxGroupsPerRequest: number };
/** The execution states a member's Agent can report; the labels live in the catalogs. */
const executionStates: Record<string, MessageId> = {
  queued: 'creation.state.queued',
  unknown: 'groupchat.state.executionUnknown',
  ready: 'groupchat.state.ready',
  running: 'groupchat.state.running',
  waiting_owner: 'groupchat.state.waitingOwner',
  unavailable: 'contacts.directory.offline',
};
export const groupState = (member: GroupSnapshot['roster'][number]) => member.kind === 'agent' ? t(executionStates[member.execution || ''] ?? 'webworkspace.source.status.unknown') : member.id === 'self' ? t('groupchat.roster.owner') : member.presence === 'recently_active' ? t('groupchat.state.recentlyActive') : t('webworkspace.source.status.unknown');
