import { t } from '@agentstudio/i18n';
import { GroupPeople } from './GroupPeople';
import { Avatar } from './ContactAvatar';
import { groupState, type GroupSnapshot } from './group-types';
import type { Contact } from './types';
import { useI18n } from './use-i18n';
export function GroupRoster({ roster, server, onRemove, disabled, pending }: { server?: string; roster: GroupSnapshot['roster']; onRemove?: (id: string) => void; disabled?: boolean; pending?: boolean }) {
  useI18n();
  return <div className="group-roster" data-testid="group-roster"><GroupPeople people={roster.map(member => ({
    key: member.id, server: server ?? t('timeline.directory.local'), name: member.name + ' ' + (member.handle ?? ''), row: <div className="group-member" key={member.id}><Avatar contact={member as unknown as Contact} size="small" /><span className="group-member-details"><strong>{member.name}<small>{member.kind === 'agent' ? 'AI' : member.id === 'self' ? t('groupchat.roster.owner') : t('timeline.sender.friend')}</small></strong><small>{groupState(member)}</small></span>{onRemove && member.id.startsWith('guest_') && <button type="button" disabled={disabled} aria-busy={pending || undefined} aria-disabled={pending || disabled || undefined} onClick={() => onRemove(member.id)} aria-label={t('groupchat.roster.removeLabel', { name: member.name })}>{t('social.editor.remove')}</button>}</div>,
  }))} /></div>;
}
