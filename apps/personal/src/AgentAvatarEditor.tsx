import { useState, type CSSProperties } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from './use-i18n';
import { Avatar } from './ContactAvatar';
import { avatarPalettes, activityLabels } from './agent-avatar';
import { avatarChoices } from '../server/agent-avatar.mjs';
import type { AgentAvatar, AvatarActivity } from './types';

const eyeLabelIds: readonly MessageId[] = ['agentprofile.avatar.eyeRound', 'agentprofile.avatar.eyeSmiling', 'agentprofile.avatar.eyeScreen', 'agentprofile.avatar.eyeGoggles'];
const mouthLabelIds: readonly MessageId[] = ['agentprofile.avatar.mouthSmile', 'agentprofile.avatar.mouthGrin', 'agentprofile.avatar.mouthGrille', 'agentprofile.avatar.mouthWave'];
const topLabelIds: readonly MessageId[] = ['agentprofile.avatar.topAntenna', 'agentprofile.avatar.topRadar', 'agentprofile.avatar.topAngular', 'agentprofile.avatar.topBulb'];
const featureLabels = {
  eyes: { label: 'agentprofile.avatar.featureEyes', options: eyeLabelIds },
  mouth: { label: 'agentprofile.avatar.featureMouth', options: mouthLabelIds },
  top: { label: 'agentprofile.avatar.featureTop', options: topLabelIds },
} as const satisfies Record<'eyes' | 'mouth' | 'top', { label: MessageId; options: readonly MessageId[] }>;
const stateLabelIds = {
  idle: 'agentprofile.avatar.stateIdle',
  thinking: 'agentprofile.avatar.stateThinking',
  working: 'agentprofile.avatar.stateWorking',
  waiting: 'agentprofile.avatar.stateWaiting',
  completed: 'agentprofile.avatar.stateCompleted',
} as const satisfies Record<'idle' | 'thinking' | 'working' | 'waiting' | 'completed', MessageId>;
export function AgentAvatarEditor({ value, name, onChange }: { value: AgentAvatar; name: string; onChange: (avatar: AgentAvatar) => void }) {
  useI18n();
  const [candidates, setCandidates] = useState(() => [value.seed, ...Array.from({ length: 3 }, (_, i) => `${value.seed.slice(0, 80)}:candidate:0:${i}`)]);
  const [preview, setPreview] = useState<AvatarActivity['state']>('thinking');
  const contact = (avatar: AgentAvatar) => ({ kind: 'agent' as const, name: name || t('agentprofile.avatar.defaultName'), color: avatar.palette, avatar });
  return <section className="im-agent-appearance" data-testid="im-agent-appearance" aria-label={t('agentprofile.avatar.ariaLabel')}>
    <div className="im-avatar-studio">
      <div className="im-avatar-studio-preview" data-testid="im-avatar-preview"><Avatar contact={contact(value)} size="hero" activity={{ state: preview, runId: preview, completedAt: preview === 'completed' ? new Date().toISOString() : undefined }} /></div>
      <div className="im-avatar-studio-copy"><strong>{t('agentprofile.avatar.giveALook')}</strong><p>{t('agentprofile.avatar.lookHint')}</p><span className={`im-avatar-preview-status ${preview}`}><i />{activityLabels[preview]}</span></div>
    </div>
    <div className="im-avatar-candidate-heading"><span>{t('agentprofile.avatar.chooseLook')}</span><button type="button" className="im-text-button" data-testid="im-avatar-regenerate" onClick={() => setCandidates([value.seed, ...Array.from({ length: 3 }, () => crypto.randomUUID())])}><RefreshCw size={13} />{t('agentprofile.avatar.newSet')}</button></div>
    <div className="im-avatar-candidates" aria-label={t('agentprofile.avatar.candidatesLabel')}>{candidates.map((seed, i) => <button type="button" key={seed} aria-label={t('agentprofile.avatar.candidateLabel', { index: i + 1 })} aria-pressed={value.seed === seed} data-testid={`im-avatar-candidate-${i}`} onClick={() => onChange({ ...value, seed })}><Avatar contact={contact({ ...value, seed })} size="large" activity={{ state: 'idle' }} />{value.seed === seed && <span className="im-avatar-candidate-check"><Check size={12} /></span>}</button>)}</div>
    <div className="im-avatar-palette-row" aria-label={t('agentprofile.avatar.paletteLabel')}>{Object.entries(avatarPalettes).map(([id, palette]) => <button type="button" key={id} style={{ '--palette': palette.color } as CSSProperties} aria-pressed={value.palette === id} data-testid={`im-avatar-palette-${id}`} onClick={() => onChange({ ...value, palette: id as AgentAvatar['palette'] })}><i>{value.palette === id && <Check size={12} />}</i>{palette.label}</button>)}</div>
    <div className="im-avatar-features">{(['eyes', 'mouth', 'top'] as const).map(field => <label key={field}>{t(featureLabels[field].label)}<select value={value[field]} data-testid={`im-avatar-${field}`} onChange={e => onChange({ ...value, [field]: e.target.value })}>{avatarChoices[field].map((option, j) => <option value={option} key={option}>{t(featureLabels[field].options[j]!)}</option>)}</select></label>)}</div>
    <div className="im-avatar-motion-heading"><label><input type="checkbox" checked={value.motion} data-testid="im-avatar-motion" onChange={e => onChange({ ...value, motion: e.target.checked })} />{t('agentprofile.avatar.motion')}</label><small>{t('agentprofile.avatar.motionHint')}</small></div>
    <div className="im-avatar-state-preview" aria-label={t('agentprofile.avatar.motionPreview')}>{(['idle', 'thinking', 'working', 'waiting', 'completed'] as const).map(state => <button type="button" key={state} aria-pressed={preview === state} data-testid={`im-avatar-state-${state}`} onClick={() => setPreview(state)}>{t(stateLabelIds[state])}</button>)}</div>
    <p className="im-field-hint">{t('agentprofile.avatar.previewHint')}</p>
  </section>;
}
