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
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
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
  const display = (name: string) => codex ? name.replace(/^gpt-(\d+(?:\.\d+)?)[ -]([a-z]+)$/i,
    (_, version, variant: string) => `GPT-${version} ${variant.charAt(0).toUpperCase()}${variant.slice(1).toLowerCase()}`) : name;
  const defaultName = display(defaultModel?.name || profile.defaults.model || "");
  const longList = profile.models.length > 4;
  const ranked = [...profile.models];
  if (codex) {
    const version = (id: string) => /^gpt-(\d+(?:\.\d+)?)/i.exec(id)?.[1] || "";
    ranked.sort((a, b) => version(b.id).localeCompare(version(a.id), "en", { numeric: true }));
  }
  const search = query.toLowerCase().trim();
  const label = (item: AgentProfile["models"][number]) => display(item.name || item.id);
  const matches = search ? ranked.filter(item => [item.name, label(item), item.provider, item.id]
    .some(part => part?.toLowerCase().includes(search))) : ranked;
  const visible = !longList ? ranked : expanded ? matches : ranked.filter(item => item !== defaultModel).slice(0, 3);
  if (selected && !followsModel && !custom && !visible.includes(selected)) visible.unshift(selected);
  const collapse = () => { setExpanded(false); setQuery(""); };
  const updateModel = (next: AgentConfiguration) => {
    const nextModel = findModel(
      (next.modelMode === "follow" ? profile.defaults.provider : next.provider) || "",
      (next.modelMode === "follow" ? profile.defaults.model : next.model) || "",
    );
    const allowed = nextModel?.thinkingLevels || profile.thinkingLevels;
    onChange({ ...next, thinking: value.thinking === "follow" || allowed.includes(value.thinking) ? value.thinking : "follow" });
  };

  const option = (item: AgentProfile["models"][number]) => <option key={modelKey(item.provider, item.id)}
    value={modelKey(item.provider, item.id)}>{profile.providers.length > 1 ? `${label(item)} · ${item.provider}` : label(item)}</option>;
  const cached = visible.filter(item => item.cached);
  return <section className="im-agent-options" aria-label={t("agentprofile.options.ariaLabel")} data-testid="im-agent-options">
    {longList && expanded && <input type="search" autoFocus className="bot-model-query" value={query} data-testid="im-model-search"
      aria-label={t("agentprofile.model.search")} placeholder={t("agentprofile.model.search")}
      onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
      onChange={event => setQuery(event.target.value)} />}
    <div className="im-agent-fields">
      <label>{t("agentprofile.model.label")}
        <select data-testid="im-model-select" value={modelSelection} onChange={event => {
          const option = event.target.value;
          if (option === "more") { setExpanded(true); return; }
          collapse();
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
          {visible.filter(item => !item.cached).map(option)}
          {cached.length > 0 && <optgroup label={t("agentprofile.model.unverified")}>{cached.map(option)}</optgroup>}
          {longList && !expanded && <option value="more">{t("agentprofile.model.more")}</option>}
          {supportsCustom && (!longList || expanded || custom) && <option value="fixed">{t("agentprofile.model.custom")}</option>}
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
      {expanded && longList ? <button type="button" className="im-text-button" onClick={collapse} data-testid="im-model-less">{t("agentprofile.model.less")}</button>
        : <span className="im-field-hint">{selected?.cached ? t("agentprofile.model.cached") : t("agentprofile.options.effectiveHint")}</span>}
      {(!longList || expanded) && <button type="button" className="im-text-button" disabled={refreshing} onClick={onRefresh} data-testid="im-profile-refresh">{refreshing ? t("agentprofile.options.refreshing") : t("agentprofile.options.refresh")}</button>}
    </div>
  </section>;
}
