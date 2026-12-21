import { useState } from "react";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import type { AgentConfiguration, AgentProfile } from "./types";

const thinkingLabelIds: Record<string, MessageId | undefined> = {
  off: "sharing.motion.off", none: "sharing.motion.off", minimal: "agentprofile.thinking.minimal", low: "agentprofile.thinking.low", medium: "agentprofile.thinking.medium",
  high: "agentprofile.thinking.high", xhigh: "agentprofile.thinking.veryHigh", max: "agentprofile.thinking.max", ultra: "agentprofile.thinking.ultra",
};
const thinkingLabel = (level: string) => { const id = thinkingLabelIds[level]; return id ? t(id) : level; };
const modelKey = (provider: string, model: string) => JSON.stringify([provider, model]);

export function AgentOptions({ profile, value, onChange, refreshing, onRefresh }: {
  profile?: AgentProfile | null; value: AgentConfiguration; onChange: (value: AgentConfiguration) => void; refreshing: boolean; onRefresh: () => void;
}) {
  useI18n();
  const [manual, setManual] = useState(false);
  if (!profile?.thinkingLevels.length) return <p className="im-field-hint">{t("agentprofile.options.serviceManaged")}</p>;

  const followsModel = value.modelMode === "follow";
  const provider = (followsModel ? profile.defaults.provider : value.provider) || "";
  const model = (followsModel ? profile.defaults.model : value.model) || "";
  const findModel = (provider: string, model: string) => profile.models.find(item => item.provider === provider && item.id === model);
  const selected = findModel(provider, model);
  const defaultModel = findModel(profile.defaults.provider || "", profile.defaults.model || "");
  const levels = selected?.thinkingLevels || profile.thinkingLevels;
  const codex = profile.agentId === "codex";
  const supportsCustom = profile.agentId !== "pi";
  const custom = !followsModel && supportsCustom && (manual || !selected);
  const modelSelection = followsModel ? "follow" : custom ? "fixed" : modelKey(provider, model);
  const defaultThinking = profile.modelThinkingLevels?.[`${provider}/${model}`]
    || (codex && (model !== (profile.defaults.model || "") || provider !== (profile.defaults.provider || "")) ? "low" : profile.defaults.thinking);
  const automaticThinking = selected?.reasoning === false ? "off" : defaultThinking;
  const defaultName = defaultModel?.name || profile.defaults.model;
  const updateModel = (next: AgentConfiguration) => {
    const nextModel = findModel(
      (next.modelMode === "follow" ? profile.defaults.provider : next.provider) || "",
      (next.modelMode === "follow" ? profile.defaults.model : next.model) || "",
    );
    const allowed = nextModel?.thinkingLevels || profile.thinkingLevels;
    onChange({ ...next, thinking: value.thinking === "follow" || allowed.includes(value.thinking) ? value.thinking : "follow" });
  };

  const option = (item: AgentProfile["models"][number]) => <option key={modelKey(item.provider, item.id)}
    value={modelKey(item.provider, item.id)}>{profile.providers.length > 1 ? `${item.name} · ${item.provider}` : item.name}</option>;
  const cached = profile.models.filter(item => item.cached);
  return <section className="im-agent-options" aria-label={t("agentprofile.options.ariaLabel")} data-testid="im-agent-options">
    <div className="im-agent-fields">
      <label>{t("agentprofile.model.label")}
        <select data-testid="im-model-select" value={modelSelection} onChange={event => {
          const option = event.target.value;
          setManual(option === "fixed");
          if (option === "follow") {
            updateModel({ modelMode: "follow", thinking: value.thinking });
          } else if (option === "fixed") {
            updateModel({ modelMode: "fixed", provider: provider || profile.providers[0], model, thinking: value.thinking });
          } else {
            const next = profile.models.find(item => modelKey(item.provider, item.id) === option);
            if (next) updateModel({ modelMode: "fixed", provider: next.provider, model: next.id, thinking: value.thinking });
          }
        }}>
          <option value="follow">{defaultName ? t("agentprofile.model.defaultWithName", { name: defaultName }) : t("agentprofile.model.default")}</option>
          {!followsModel && !custom && !selected && <option value={modelSelection} disabled>{t("agentprofile.model.unavailable", { model: model || t("agentprofile.model.selected") })}</option>}
          {profile.models.filter(item => !item.cached).map(option)}
          {cached.length > 0 && <optgroup label={t("agentprofile.model.cached")}>{cached.map(option)}</optgroup>}
          {supportsCustom && <option value="fixed">{t("agentprofile.model.custom")}</option>}
        </select>
      </label>
      <label>{t("card.profile.thinking")}
        <select data-testid="im-model-thinking" value={value.thinking} onChange={event => onChange({ ...value, thinking: event.target.value })}>
          <option value="follow">{automaticThinking ? t("agentprofile.thinking.option", { prefix: t("preferences.modeDefault"), level: thinkingLabel(automaticThinking) }) : t("agentprofile.thinking.defaultDepth")}</option>
          {!levels.includes(value.thinking) && value.thinking !== "follow" && <option value={value.thinking} disabled>{t("agentprofile.thinking.unsupported", { level: thinkingLabel(value.thinking) })}</option>}
          {levels.map(level => <option key={level} value={level}>{thinkingLabel(level)}</option>)}
        </select>
      </label>
      {custom && <>
        <label>{t("card.profile.provider")}
          <select data-testid="im-model-provider" value={provider} onChange={event => updateModel({ ...value, provider: event.target.value })}>
            {provider && !profile.providers.includes(provider) && <option value={provider} disabled>{t("agentprofile.options.providerUnavailable", { provider })}</option>}
            {profile.providers.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <label>{t("agentprofile.model.idLabel")}
          <input required maxLength={160} value={model} data-testid="im-model-name" onChange={event => updateModel({ ...value, model: event.target.value })} placeholder={t("agentprofile.model.idPlaceholder")} />
        </label>
      </>}
    </div>
    <div className="im-agent-options-footer">
      <span className="im-field-hint">{t("agentprofile.options.effectiveHint")}</span>
      <button type="button" className="im-text-button" disabled={refreshing} onClick={onRefresh} data-testid="im-profile-refresh">{refreshing ? t("agentprofile.options.refreshing") : t("agentprofile.options.refresh")}</button>
    </div>
  </section>;
}
