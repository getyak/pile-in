import { BookOpen, Braces, FileText, Globe, Hash, Layers, Mountain, Search, Sparkles, Waves } from "lucide-react";
import {
  siAirtable, siAtlassian, siClickup, siCloudflare, siCloudinary, siGithub, siGitlab, siGmail,
  siGooglecalendar, siGoogledocs, siGoogledrive, siGooglesheets, siGoogletasks, siHuggingface,
  siLinear, siMiro, siNeon, siNotion, siPosthog, siPostman, siResend, siSentry, siStripe,
  siSupabase, siTodoist, siWix, siZapier,
} from "simple-icons";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import type { Integrations } from "./types";

export type Preset = Integrations["presets"][number];
export const categories = {
  any: "catalog.any", work: "catalog.work", development: "catalog.development", research: "catalog.categoryResearch",
  mail: "catalog.mail", design: "catalog.design", cloud: "catalog.cloud",
} as const;
export type Category = keyof typeof categories;
export const sources = {
  all: "catalog.source", official: "catalog.official", community: "catalog.community", custom: "catalog.custom",
} as const;
export type Source = keyof typeof sources;
export function SourcePicker({ value, onChange, testId, disabled }: { disabled?: boolean; value: Source; onChange: (value: Source) => void; testId: string }) {
  useI18n();
  return <select disabled={disabled} aria-label={t("catalog.source")} className="tool-source" data-testid={testId} value={value}
    onChange={event => onChange(event.target.value as Source)}>
    {(Object.keys(sources) as Source[]).map(key => <option key={key} value={key}>{t(sources[key])}</option>)}
  </select>;
}

const brands: Record<string, { path: string; hex: string }> = {
  notion: siNotion, linear: siLinear, github: siGithub, gitlab: siGitlab, miro: siMiro, todoist: siTodoist,
  supabase: siSupabase, sentry: siSentry, clickup: siClickup, gmail: siGmail, gcalendar: siGooglecalendar,
  gdrive: siGoogledrive, gdocs: siGoogledocs, gsheets: siGooglesheets, gtasks: siGoogletasks, huggingface: siHuggingface,
  "cf-docs": siCloudflare, "cf-observe": siCloudflare, atlassian: siAtlassian, airtable: siAirtable, zapier: siZapier,
  resend: siResend, postman: siPostman, stripe: siStripe, neon: siNeon, posthog: siPosthog, cloudinary: siCloudinary, wix: siWix,
};
const icons = {
  deepwiki: BookOpen, exa: Globe, "openai-docs": Sparkles, "ms-learn": FileText,
  slack: Hash, tavily: Search, heroku: Mountain, context7: Layers, amplitude: Waves, monday: Layers,
};
export function ToolIcon({ id }: { id: string }) {
  const brand = Object.hasOwn(brands, id) && brands[id];
  const Icon = Object.hasOwn(icons, id) ? icons[id as keyof typeof icons] : Braces;
  return <span className="plugin-symbol" data-tool={id} aria-hidden="true"
    style={brand && !["github", "notion", "resend", "wix", "sentry", "miro"].includes(id) ? { color: `#${brand.hex}` } : undefined}>
    {brand ? <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor"><path d={brand.path} /></svg> : <Icon size={22} strokeWidth={1.8} />}
  </span>;
}

const aliases: Record<string, string> = {
  github: "pr pull request issue 代码 仓库 发版", gitlab: "mr 代码 仓库 发版", linear: "issue 工单 需求 缺陷",
  notion: "wiki 笔记 文档 知识库", exa: "web 查资料 搜索 网页", deepwiki: "代码 仓库", gcalendar: "开会 会议 约时间 日历",
  gdrive: "云盘 网盘 文件", gsheets: "表格 spreadsheet", gmail: "邮件 邮箱 email", slack: "群聊 消息", miro: "白板 画图",
  atlassian: "jira confluence 工单 文档", sentry: "报错 bug", todoist: "待办 提醒", gtasks: "待办 提醒", context7: "查文档",
};
type Service = Pick<Preset, "id" | "name" | "category" | "registry"> & { description?: string; connectionName?: string };
export function matchesService(item: Service, query: string, category: Category = "any") {
  if (category !== "any" && item.category !== category) return false;
  const text = [item.id, item.name, item.connectionName, item.description, item.registry?.name, aliases[item.id],
    item.category && t(categories[item.category])].join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(word => text.includes(word));
}
