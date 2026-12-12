import { useState } from "react";
import type { ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import "./agent-share-onboarding.css";

export type AgentShareMotion = { entrance?: "fade" | "rise"; avatar?: "float" | "pulse"; cue?: "glow" };
export type AgentShareGuide = { welcome?: string; starters?: string[]; motion?: AgentShareMotion };
export type AgentShareGuideDraft = { welcome: string; starters: string[]; motion: AgentShareMotion };

export function shareGuideSnapshot({ welcome, starters, motion }: AgentShareGuideDraft): AgentShareGuide | undefined {
  const prompts = starters.map(text => text.trim()).filter(Boolean);
  const { entrance, avatar, cue } = motion;
  const effects = { entrance, avatar, cue };
  const cleaned = welcome.trim();
  if (!cleaned && !prompts.length && !entrance && !avatar && !cue) return undefined;
  return { ...(cleaned && { welcome: cleaned }), ...(prompts.length && { starters: prompts }),
    ...((entrance || avatar || cue) && { motion: effects }) };
}

export function shareMotionAttributes(motion: AgentShareMotion | undefined) {
  return { "data-share-entrance": motion?.entrance, "data-share-avatar": motion?.avatar, "data-share-cue": motion?.cue };
}

export function AgentShareGuideContent({ guide, onPick, disabled }: {
  guide?: AgentShareGuide; onPick?: (text: string) => void; disabled?: boolean;
}) {
  useI18n();
  if (!guide?.welcome && !guide?.starters?.length) return null;
  return <div className="share-onboarding-guide" data-testid="agent-share-guide">
    {guide.welcome && <p dir="auto" className="share-onboarding-welcome" data-testid="agent-share-welcome">{guide.welcome}</p>}
    {!!guide.starters?.length && <div>
      <strong>{onPick ? t("card.guide.pickStarter") : t("card.guide.tryAsking")}</strong>
      <ul>{guide.starters.map((text, index) => <li key={index}>
        {onPick ? <button type="button" className="friends-button" dir="auto" disabled={disabled}
          data-testid={`agent-share-starter-${index}`} onClick={() => onPick(text)}>{text}</button> : <span dir="auto">{text}</span>}
      </li>)}</ul>
    </div>}
  </div>;
}

export function AgentShareGuideEditor({ guide, onChange, preview, invalid }: {
  guide: AgentShareGuideDraft; onChange: (draft: AgentShareGuideDraft) => void; preview: ReactNode; invalid: boolean;
}) {
  const [play, setPlay] = useState(0);
  useI18n();
  const snapshot = shareGuideSnapshot(guide);
  return <>
    <label className="friends-field">{t("sharing.guide.welcome")}
      <textarea value={guide.welcome} rows={2} maxLength={200} data-testid="im-agent-share-welcome"
        placeholder={t("sharing.guide.welcomePlaceholder")}
        onChange={event => onChange({ ...guide, welcome: event.target.value })} />
    </label>
    <fieldset className="share-onboarding-editor">
      <legend>{t("sharing.guide.starters")}</legend>
      {guide.starters.map((value, index) => <input key={index} value={value} maxLength={160}
        aria-label={t("sharing.guide.starterLabel", { index: index + 1 })} placeholder={t("sharing.guide.starterPlaceholder", { index: index + 1 })}
        data-testid={`im-agent-share-starter-${index}`}
        onChange={event => onChange({ ...guide, starters: guide.starters.map((text, position) => position === index ? event.target.value : text) })} />)}
      {invalid && <p className="friends-error" role="alert">{t("sharing.guide.startersDuplicate")}</p>}
    </fieldset>
    <details className="share-onboarding-options">
      <summary data-testid="im-agent-share-advanced">{t("sharing.motion.legend")}</summary>
      <label className="friends-field">{t("sharing.motion.entrance")}
        <select value={guide.motion.entrance ?? ""} data-testid="im-agent-share-motion-entrance"
          onChange={event => onChange({ ...guide, motion: { ...guide.motion, entrance: (event.target.value || undefined) as AgentShareMotion["entrance"] } })}>
          <option value="">{t("sharing.motion.off")}</option><option value="fade">{t("sharing.motion.fade")}</option><option value="rise">{t("sharing.motion.rise")}</option>
        </select>
      </label>
      <label className="friends-field">{t("sharing.motion.avatar")}
        <select value={guide.motion.avatar ?? ""} data-testid="im-agent-share-motion-avatar"
          onChange={event => onChange({ ...guide, motion: { ...guide.motion, avatar: (event.target.value || undefined) as AgentShareMotion["avatar"] } })}>
          <option value="">{t("sharing.motion.off")}</option><option value="float">{t("sharing.motion.float")}</option><option value="pulse">{t("sharing.motion.pulse")}</option>
        </select>
      </label>
      <label className="friends-field">{t("sharing.motion.cue")}
        <select value={guide.motion.cue ?? ""} data-testid="im-agent-share-motion-cue"
          onChange={event => onChange({ ...guide, motion: { ...guide.motion, cue: event.target.value === "glow" ? "glow" : undefined } })}>
          <option value="">{t("sharing.motion.off")}</option><option value="glow">{t("sharing.motion.glow")}</option>
        </select>
      </label>
    </details>
    <details className="share-onboarding-options">
      <summary data-testid="im-agent-share-preview" onClick={() => setPlay(current => current + 1)}>{t("sharing.preview.legend")}</summary>
      <div key={play} className="share-onboarding-preview" {...shareMotionAttributes(snapshot?.motion)}>
        <div className="agent-share-identity">{preview}</div>
        <AgentShareGuideContent guide={snapshot} />
        <span className="friends-button primary share-onboarding-cue">{t("sharing.preview.start")}</span>
      </div>
      {snapshot?.motion && <button type="button" className="friends-text" onClick={() => setPlay(current => current + 1)}
        data-testid="im-agent-share-replay">{t("sharing.preview.replay")}</button>}
    </details>
  </>;
}
