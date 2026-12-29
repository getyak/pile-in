import { activeLocale, numberFormat, t } from "@agentstudio/i18n";
import { ChevronDown } from "lucide-react";
import { CLI_AGENT_NAMES } from "../server/local-agent-ids.mjs";
import { runUsage, type RunUsage } from "../server/run-phase.mjs";
import { useI18n } from "./use-i18n";
import { formatUsd, summarizePlanUsage, tokenCount } from "./execution-usage";
import type { TaskCardStep } from "./task-card";
import "./execution-usage.css";

type Figures = Partial<Pick<RunUsage, "inputTokens" | "cachedInputTokens" | "outputTokens" | "costUsd">> & { partial?: boolean };

function estimate(cost?: number) {
  return cost === undefined ? t("task.usage.noCost") : t("task.usage.cost", { amount: formatUsd(cost) });
}

function breakdown(item: Figures) {
  const n = numberFormat(activeLocale());
  return [
    item.inputTokens !== undefined && t("task.usage.input", { count: n.format(item.inputTokens) }),
    item.cachedInputTokens !== undefined && t("task.usage.cached", { count: n.format(item.cachedInputTokens) }),
    item.outputTokens !== undefined && t("task.usage.output", { count: n.format(item.outputTokens) }),
    item.partial && t("task.usage.partial"),
  ].filter(Boolean).join(" · ");
}

export function RunUsageLine({ usage }: { usage: RunUsage }) {
  useI18n();
  const item = usage.scope === "run" && runUsage(usage.source, usage);
  if (!item) return null;
  return <div className="run-usage" data-testid="im-run-usage">
    <span>{[CLI_AGENT_NAMES[item.source], item.model, estimate(item.costUsd)].filter(Boolean).join(" · ")}</span>
    <span>{breakdown(item)}</span>
  </div>;
}

export function PlanUsage({ steps, total }: { steps: readonly TaskCardStep[]; total: number }) {
  const { t, locale } = useI18n();
  const summary = summarizePlanUsage(steps, total);
  if (!summary) return null;
  const { sums, groups } = summary;
  const tokens = tokenCount(sums);
  const currency = sums.costUsd !== undefined && sums.costUsd > 0 && sums.priced === total && !sums.partial;
  const ceiling = currency ? sums.costUsd : tokens;
  return <details className="plan-usage" data-testid="im-agent-work-usage">
    <summary data-testid="im-agent-work-usage-toggle">
      <strong>{t("task.usage.plan")}</strong>
      <span>{[tokens !== undefined && t("task.usage.tokens", { count: numberFormat(locale).format(tokens) }),
        sums.partial && t("task.usage.partial")].filter(Boolean).join(" · ")}</span>
      <b>{estimate(sums.costUsd)}</b>
      {sums.priced > 0 && sums.priced < total && <span>{t("task.usage.priced", { count: sums.priced, total })}</span>}
      <ChevronDown size={16} aria-hidden="true" />
    </summary>
    {groups.map(group => {
      const amount = currency ? group.costUsd : tokenCount(group);
      const share = ceiling !== undefined && ceiling > 0 && amount !== undefined ? amount / ceiling : undefined;
      return <div key={group.key} className="plan-usage-row" data-testid="im-agent-work-usage-group">
        <div><strong dir="auto">{group.name}</strong><span>{t("task.usage.steps", { numbers: group.steps.join(", ") })}</span>
          <bdi>{CLI_AGENT_NAMES[group.source]}{group.model && " · " + group.model}</bdi></div>
        <div><span>{breakdown(group)}</span><strong>{estimate(group.costUsd)}</strong>
          {group.priced > 0 && group.priced < group.steps.length &&
            <span>{t("task.usage.priced", { count: group.priced, total: group.steps.length })}</span>}</div>
        {share !== undefined && <div className="plan-usage-share">
          <span className="plan-usage-bar" aria-hidden="true"><i style={{ width: (100 * share) + "%" }} /></span>
          {t(currency ? "task.usage.costShare" : "task.usage.tokenShare", {
            share: numberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(share),
          })}
        </div>}
      </div>;
    })}
    <p>{t("task.usage.guide")}</p>
  </details>;
}
