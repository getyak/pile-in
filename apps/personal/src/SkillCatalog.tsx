import { useEffect, useState } from "react";
import { Check, ChevronRight, Files, GitPullRequest, ListChecks, NotebookPen, MessagesSquare, Map, Rocket, BookOpen, Scale, SearchCheck } from "lucide-react";
import { api, key } from "./api";
import { Modal } from "./ConversationPanels";
import type { Contact } from "./types";
import { useI18n } from "./use-i18n";
import { isBuiltInAgentId } from "../server/local-agent-ids.mjs";

const skills = {
  review: GitPullRequest, release: NotebookPen, sources: SearchCheck,
  compare: Scale, minutes: Files, tasks: ListChecks,
};
type Skill = keyof typeof skills;
const packIcons = { shipping: Rocket, research: BookOpen, meeting: MessagesSquare, planning: Map };
const packs = {
  shipping: { items: ["review", "release"], tools: ["github", "gitlab"] },
  research: { items: ["sources", "compare"], tools: ["exa", "deepwiki"] },
  meeting: { items: ["minutes", "tasks"], tools: ["notion", "linear"] },
  planning: { items: ["compare", "tasks"], tools: ["linear", "github"] },
} as const;
type Pack = keyof typeof packs;
type Item = Skill | Pack;
const skillIds = Object.keys(skills) as Skill[];
const packIds = Object.keys(packs) as Pack[];
export const catalogCounts = { skills: skillIds.length, packs: packIds.length };
const isPack = (item: Item): item is Pack => Object.hasOwn(packs, item);
const contents = (item: Item): readonly Skill[] => isPack(item) ? packs[item].items : [item];
const pathFor = (id: Skill) => `skills/pile-${id}/SKILL.md`;

export function SkillCatalog({ view, query, contacts, tools, onConnect, onDiscover }: {
  view: "skills" | "packs"; query: string; contacts: Contact[];
  tools: { id: string; name: string }[]; onConnect: (name: string) => void; onDiscover: () => void;
}) {
  const { t } = useI18n();
  const agents = contacts.filter(person => person.kind === "agent" && !person.systemRole && person.added !== false &&
    person.binding?.type === "local" && isBuiltInAgentId(person.binding.localAgentId) && person.execution?.runtime?.protocol !== "acp");
  const [selected, setSelected] = useState("");
  const agent = agents.find(person => person.id === selected) ?? (!selected && agents.length === 1 ? agents[0] : undefined);
  const [current, setCurrent] = useState<Item>();
  const [index, setIndex] = useState<{ agent: string; paths: string[] }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const endpoint = agent && `/contacts/${agent.id}/workspace`;
  const paths = index?.agent === agent?.id ? index?.paths : undefined;
  const title = (id: Item) => t(`catalog.${id}`);
  const summary = (id: Item) => isPack(id) ? contents(id).map(title).join(" · ") : t(`catalog.${id}Desc`);
  const suggestions = (item: Item) => isPack(item) ? tools.filter(tool => (packs[item].tools as readonly string[]).includes(tool.id)) : [];
  const optional = current ? suggestions(current) : [];
  const available = (view === "skills" ? skillIds : packIds).filter(id =>
    [id, title(id), summary(id), ...contents(id), ...suggestions(id).map(tool => tool.name)].some(value => value.toLowerCase().includes(query)));

  useEffect(() => {
    setError(""); setNotice(""); setIndex(undefined);
    if (!endpoint || !agent) return;
    const controller = new AbortController();
    void api<{ files: { path: string }[] }>(endpoint + "/index", undefined, "GET", controller.signal).then(result => {
      if (!controller.signal.aborted) setIndex({ agent: agent.id, paths: result.files.map(file => file.path) });
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [agent?.id, endpoint, retry]);

  async function add(item: Item) {
    if (!agent || !endpoint || !paths || saving) return;
    setError(""); setNotice(""); setSaving(true);
    const saved = [...paths];
    try {
      for (const id of contents(item)) {
        const path = pathFor(id);
        if (saved.includes(path)) continue;
        const text = `---\nname: pile-${id}\ndescription: ${JSON.stringify(summary(id))}\n---\n\n# ${title(id)}\n\n${t(`catalog.${id}Text`)}\n`;
        // Create only. Workspace versions edited elsewhere belong to their owner.
        await api(endpoint, { clientId: key(), path, text, expectedRevision: 0 });
        saved.push(path);
        setIndex({ agent: agent.id, paths: [...saved] });
      }
      setNotice(t("catalog.done", { name: agent.name, count: saved.length - paths.length }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("common.error.cannotComplete"));
    } finally { setSaving(false); }
  }

  const picker = agents.length ? <label className="skill-picker">{t("catalog.target")}
    <select value={agent?.id ?? ""} data-testid="catalog-agent" disabled={saving}
      onChange={event => { setSelected(event.target.value); setNotice(""); }}>
      {!agent && <option value="">{t("social.editor.chooseAgent")}</option>}
      {agents.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
    </select>
  </label> : null;
  const failure = error && <p role="alert" className="error-text">{error} <button type="button" className="im-text-button" onClick={() => setRetry(value => value + 1)}>{t("common.reload")}</button></p>;
  return <section className="skill-catalog" data-testid={`catalog-${view}`}>
    <div className="catalog-label"><h2>{t("catalog.builtIn")}</h2>{!current && picker}</div>
    <p className="plugin-hint">{t(view === "skills" ? "catalog.skillHint" : "catalog.packHint")}</p>
    {!current && failure}
    <div className={`catalog-grid catalog-${view}`}>{available.map(id => {
      const Icon = isPack(id) ? packIcons[id] : skills[id];
      const links = suggestions(id);
      const present = contents(id).every(skill => paths?.includes(pathFor(skill)));
      return <button key={id} type="button" className="skill-card" data-testid={`catalog-item-${id}`}
        onClick={() => { setCurrent(id); setNotice(""); }}>
        <span className="plugin-symbol" data-tool={id}><Icon size={22} strokeWidth={1.8} /></span>
        <span><strong>{title(id)}</strong><small>{summary(id)}</small>
          {links.length > 0 && <small className="pack-links">{t("catalog.optional")} · {links.map(tool => tool.name).join(" / ")}</small>}
        </span>
        {present ? <Check className="catalog-added" size={17} aria-label={t("catalog.added")} /> : <ChevronRight size={16} />}
      </button>;
    })}</div>
    {!available.length && <p className="plugin-empty" role="status">{t("chatlist.empty.search")}</p>}
    {current && <Modal title={title(current)} className="im-dialog skill-dialog" onClose={() => { if (!saving) setCurrent(undefined); }}>
      <div className="skill-detail" data-testid="catalog-preview">
        <h3>{t(isPack(current) ? "catalog.inPack" : "catalog.template")}</h3>
        {contents(current).map(id => <article key={id}>
          {isPack(current) && <strong>{title(id)}</strong>}
          <p>{t(`catalog.${id}Text`)}</p>
          <small>{pathFor(id)} {paths?.includes(pathFor(id)) && <b>{t("catalog.added")}</b>}</small>
        </article>)}
        {optional.length > 0 && <div className="skill-tools">{t("catalog.optional")}
          {optional.map(tool =>
            <button type="button" key={tool.id} className="im-text-button" data-testid={`catalog-tool-${tool.id}`} disabled={saving}
              onClick={() => { setCurrent(undefined); onConnect(tool.name); }}>{tool.name} ↗</button>)}
        </div>}
        <p className="plugin-hint">{t("catalog.how")}</p>
        {failure}
        {notice && <p role="status" data-testid="catalog-done">{notice}</p>}
        {agents.length ? <div className="catalog-label">{picker}
          <button type="button" className="im-primary" data-testid="catalog-install"
            disabled={saving || !paths || contents(current).every(id => paths.includes(pathFor(id)))}
            onClick={() => void add(current)}>{saving ? t("mcp.saving") : t("catalog.add")}</button>
        </div> : <><p>{t("catalog.none")}</p><button type="button" className="im-primary" data-testid="catalog-discover" onClick={onDiscover}>{t("nav.discover")}</button></>}
      </div>
    </Modal>}
  </section>;
}
