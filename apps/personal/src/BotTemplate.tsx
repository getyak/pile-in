import { ArrowUpRight, BadgeCheck, BookOpen, Boxes, ChevronRight, Copy, Cpu, Download, MessageSquare, Plug, SlidersHorizontal } from "lucide-react";
import portrait from "@agentstudio/brand/assets/pile-in-bot.svg?no-inline";
import { botFiles, botIdentity, botRules, botSkills, botTools } from "../server/bot-template.mjs";
import { GUIDE_NAME } from "../server/guide-name.mjs";
import { Modal } from "./Modal";
import { useI18n } from "./use-i18n";
import "./bot-template.css";

export function BotWelcome({ onExplore, onConnect, onModel, onFeedback, model }: {
  onExplore(): void; onConnect(): void; onModel(): void; onFeedback?: () => void; model?: string;
}) {
  const { t } = useI18n();
  return <section className="bot-welcome" data-testid="bot-welcome">
    <img src={portrait} alt="" width="80" height="80" />
    <h2>{t("agentprofile.bot.title")} <BadgeCheck size={21} aria-hidden="true" /></h2>
    <p>{t("agentprofile.bot.intro")}</p>
    <div className="bot-start">
      <button type="button" onClick={onExplore} data-testid="bot-explore"><BookOpen />{t("agentprofile.bot.explore")}<ChevronRight /></button>
      <button type="button" onClick={onConnect} data-testid="bot-connect"><Plug />{t("agentprofile.bot.connect")}<ChevronRight /></button>
      <button type="button" onClick={onModel} data-testid="bot-model"><Cpu />{model ? `${t("agentprofile.model.label")} · ${model}` : t("agentprofile.bot.model")}<ChevronRight /></button>
    </div>
    {onFeedback && <button type="button" className="bot-feedback" onClick={onFeedback} data-testid="bot-feedback"><MessageSquare size={15}/>{t("agentprofile.bot.feedback")}</button>}
  </section>;
}

// Source of every visible/exported field is the same bundled public template.
export function BotTemplate({ onClose, onCopy, onModel, onFeedback }: {
  onClose(): void; onCopy?: () => void; onModel?: () => void; onFeedback?: () => void;
}) {
  const { t } = useI18n();
  const download = () => {
    const source = { harness: "dsh", instructions: botIdentity, files: botFiles };
    const url = URL.createObjectURL(new Blob([JSON.stringify(source, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = "pile-in-bot.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <Modal title={t("agentprofile.bot.explore")} onClose={onClose} className="im-dialog bot-dialog">
    <article className="bot-template" data-testid="bot-template">
      <header><img src={portrait} width="52" height="52" alt="" /><div><strong>{GUIDE_NAME}</strong>
        <small>DSH · {botSkills.length} Skills · MCP</small></div></header>
      <h3>{t("agentprofile.bot.about")}</h3><p>{botIdentity}</p><p>{botRules}</p>
      <details><summary data-testid="bot-skills"><BookOpen />{t("agentprofile.bot.skills")}<small>{botSkills.length}</small></summary>
        {botSkills.map(skill => <details key={skill.name}><summary data-testid={"bot-skill-" + skill.name}>{skill.title}<small>{skill.name}</small></summary><p>{skill.body}</p></details>)}
      </details>
      <details><summary data-testid="bot-tools"><Boxes />{t("agentprofile.bot.tools")}</summary>
        <p>{t("agentprofile.bot.access")}</p>
        {botTools.map(([title, ...tools]) => <p key={title}><b>{title}</b><br/>{tools.join(" · ")}</p>)}
      </details>
      <details><summary data-testid="bot-config"><SlidersHorizontal />{t("agentprofile.bot.config")}</summary>
        <p>Harness · DSH<br/>{t("agentprofile.model.label")} · {t("agentprofile.model.default")}<br/>AGENTS.md · TOOLS.md · skills/*/SKILL.md</p>
        {onModel && <button type="button" onClick={onModel} data-testid="bot-dsh"><Cpu size={16}/>{t("agentprofile.bot.dsh")}<ArrowUpRight size={14}/></button>}
      </details>
      {onFeedback && <button type="button" onClick={onFeedback} data-testid="bot-report"><MessageSquare size={16}/>{t("agentprofile.bot.feedback")}</button>}
    </article>
    <footer className="bot-copy">
      <p>{t("agentprofile.bot.privacy")}</p>
      <div>{onCopy && <button type="button" className="im-primary" onClick={onCopy} data-testid="bot-copy"><Copy size={16}/>{t("agentprofile.bot.copy")}</button>}
        <button type="button" onClick={download} data-testid="bot-download"><Download size={15}/>{t("agentprofile.bot.download")}</button>
      </div>
    </footer>
  </Modal>;
}
