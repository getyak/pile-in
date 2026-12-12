import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import type { CcSwitchExtensions, CcSwitchInventory as Inventory } from "./types";

function Extensions({ label, data }: { label: string; data: CcSwitchExtensions | null }) {
  if (!data || !data.enabled) return null;
  return <details className="integration-details"><summary>{label} · {data.enabled}</summary>
    <ul>{data.names.map((name, index) => <li key={index}>{name}</li>)}</ul>
    {data.truncated && <p className="integration-note">{t("integrations.ccswitch.truncated")}</p>}
  </details>;
}

export function CcSwitchInventory({ inventory }: { inventory?: Inventory }) {
  useI18n();
  if (!inventory || inventory.status === "not_found") return null;
  if (inventory.status === "unavailable") return <p className="integration-note" role="status" data-testid="personal-cc-switch-unavailable">{t("integrations.ccswitch.unavailable")}</p>;
  const amount = (value: number | null | undefined) => value == null ? t("integrations.ccswitch.amount.unknown") : String(value);
  return <details className="integration-details cc-switch-inventory" data-testid="personal-cc-switch">
    <summary>{t("integrations.ccswitch.title")}</summary>
    <p className="integration-note">{t("integrations.ccswitch.intro")}</p>
    {inventory.clients.map(client => <div className="integration-copy" key={client.id} data-testid={`personal-cc-switch-${client.id}`}>
      <strong>{client.name}</strong>
      <p>{t("integrations.ccswitch.client.counts", { providers: amount(client.providers?.total), selected: amount(client.providers?.selected), mcp: amount(client.mcp?.enabled), skills: amount(client.skills?.enabled), prompts: amount(client.prompts) })}</p>
      <Extensions label={t("integrations.ccswitch.client.mcp")} data={client.mcp} /><Extensions label={t("integrations.ccswitch.client.skills")} data={client.skills} />
    </div>)}
    <p className="integration-note">{t("integrations.ccswitch.profiles", { count: amount(inventory.profiles) })}</p>
  </details>;
}
