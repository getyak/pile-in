import { useEffect, useRef, useState, type FormEvent } from "react";
import { friendAction, friendError } from "./friend-api";
import { key } from "./api";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";

export type DiningPlan = {
  id: string;
  publicArea: string;
  currency: string;
  state: "collecting" | "searching" | "finished" | "cancelled" | "expired" | "failed";
  total: number;
  received: number;
  submitted: boolean;
};

/** The labels of the plan states that are not collecting; the state itself stays a protocol value. */
const stateSummary: Record<Exclude<DiningPlan["state"], "collecting">, MessageId> = {
  searching: "dining.summary.searching", finished: "dining.summary.finished", cancelled: "dining.summary.cancelled",
  expired: "dining.summary.expired", failed: "dining.summary.failed",
};

const dietOptions = [
  ["vegetarian", "dining.diet.vegetarian"], ["vegan", "dining.diet.vegan"], ["halal", "dining.diet.halal"], ["kosher", "dining.diet.kosher"],
  ["gluten-free", "dining.diet.gluten-free"], ["dairy-free", "dining.diet.dairy-free"], ["peanut-free", "dining.diet.peanut-free"],
] as const;

type Location = { latitude: number; longitude: number };
export type DiningArea = { publicArea: string; currency: string };
const areaKey = (area: DiningArea) => JSON.stringify([area.publicArea, area.currency]);

function parseLocation(value: string): Location | null {
  const [lat, lon, extra] = value.trim().split(/[,，]/).map(part => part.trim());
  if (!lat || !lon || extra !== undefined || ![lat, lon].every(part => /^[+-]?\d+(?:\.\d+)?$/.test(part))) return null;
  const latitude = Number(lat), longitude = Number(lon);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

export function FriendDining({ groupId, actorCode, owner, plan, areas, agents, reload }: {
  groupId: string;
  actorCode: string;
  owner: boolean;
  plan: DiningPlan | null;
  areas: DiningArea[];
  agents: { id: string; name: string }[];
  reload: () => Promise<void>;
}) {
  useI18n();
  const [area, setArea] = useState(areas[0] && areas.length === 1 ? areaKey(areas[0]) : "");
  const [agentId, setAgentId] = useState(agents.length === 1 ? agents[0]?.id ?? "" : "");
  const [budget, setBudget] = useState("");
  const [diets, setDiets] = useState<string[]>([]);
  const [precision, setPrecision] = useState<"area" | "precise" | "none">("area");
  const [position, setPosition] = useState<Location | null>(null);
  const [coordinateText, setCoordinateText] = useState("");
  const [distance, setDistance] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const locked = useRef(false);
  const startIdentity = useRef<{ draft: string; id: string }>(null);
  const locationToken = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; locationToken.current++; };
  }, []);

  const pending = plan?.state === "collecting" || plan?.state === "searching";
  const actualPosition = coordinateText ? parseLocation(coordinateText) : position;
  const call = async (action: string, input: Record<string, unknown>) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await friendAction(action, { groupId, actorCode, ...input });
      if (mounted.current) {
        if (action === "dining-start") startIdentity.current = null;
        locationToken.current++;
        setPosition(null);
        setCoordinateText("");
        setLocating(false);
        setBudget("");
        setDistance("");
        setDiets([]);
        setEditing(false);
        await reload();
      }
      return true;
    } catch (cause) {
      if (mounted.current) setError(friendError(cause));
      return false;
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const start = (event: FormEvent) => {
    event.preventDefault();
    const selected = areas.find(item => areaKey(item) === area);
    if (!selected) return;
    const draft = { ...selected, agentId };
    const fingerprint = JSON.stringify(draft);
    if (startIdentity.current?.draft !== fingerprint) startIdentity.current = { draft: fingerprint, id: key() };
    void call("dining-start", { ...draft, clientId: startIdentity.current.id });
  };

  const locate = () => {
    if (!navigator.geolocation) return setError(t("dining.error.geolocationUnsupported"));
    setLocating(true);
    setError("");
    const turn = ++locationToken.current;
    const current = () => mounted.current && turn === locationToken.current;
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (!current()) return;
      setLocating(false);
      setCoordinateText("");
      setPosition({ latitude: coords.latitude, longitude: coords.longitude });
    }, () => {
      if (!current()) return;
      setLocating(false);
      setError(t("dining.error.geolocationFailed"));
    }, { enableHighAccuracy: precision === "precise", maximumAge: 0, timeout: 10_000 });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!plan || (!actualPosition && precision !== "none")) return;
    const coarse = (value: number) => Math.round(value * 50) / 50;
    const origin = precision === "area" && actualPosition
      ? { latitude: coarse(actualPosition.latitude), longitude: coarse(actualPosition.longitude) }
      : actualPosition;
    void call("dining-submit", { planId: plan.id, input: {
      origin: precision === "none" ? null : { ...origin, precision },
      budget: budget ? Number(budget) : null, diets, maxDistanceKm: precision === "none" ? null : Number(distance),
    } });
  };

  if (!plan && (!owner || !agents.length || !areas.length)) return null;
  const summary = !plan ? t("dining.summary.start") : plan.state === "collecting"
    ? t("dining.summary.collecting", { received: plan.received, total: plan.total })
    : t(stateSummary[plan.state]);
  return <details className="friends-card" data-testid="friends-dining" open={pending || undefined}>
    <summary data-testid="friends-dining-toggle">{summary}</summary>
    {plan && <small className="friends-muted">{plan.publicArea} · {plan.currency}</small>}
    {owner && !pending && agents.length > 0 && areas.length > 0 && <form onSubmit={start} className="friends-dining-form">
      <label className="friends-field">{t("dining.form.areaLabel")}<select required value={area} onChange={event => setArea(event.target.value)}
        data-testid="friends-dining-area"><option value="">{t("dining.form.areaPlaceholder")}</option>
        {areas.map(item => <option value={areaKey(item)} key={areaKey(item)}>{item.publicArea} · {item.currency}</option>)}</select></label>
      <label className="friends-field">{t("dining.form.agentLabel")}<select required value={agentId} data-testid="friends-dining-agent"
        onChange={event => setAgentId(event.target.value)}><option value="">{t("dining.form.agentPlaceholder")}</option>
        {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
      <button type="submit" className="friends-button primary" disabled={busy} data-testid="friends-dining-start">{t("dining.action.start")}</button>
    </form>}
    {plan?.state === "collecting" && (!plan.submitted || editing) && <form className="friends-dining-form" autoComplete="off" onSubmit={submit}>
      <label className="friends-field">{t("dining.form.budgetLabel", { currency: plan.currency })}<input type="number" min={1} max={1000000} step={1}
        placeholder={t("dining.form.budgetPlaceholder")} value={budget} onChange={event => setBudget(event.target.value)} data-testid="friends-dining-budget" /></label>
      <fieldset className="friends-options"><legend>{t("dining.form.dietsLegend")}</legend>{dietOptions.map(([id, label]) => <label key={id}>
        <input type="checkbox" data-testid={`friends-dining-diet-${id}`} checked={diets.includes(id)}
          onChange={event => setDiets(current => event.target.checked ? [...current, id] : current.filter(diet => diet !== id))} />{t(label)}
      </label>)}</fieldset>
      <label className="friends-field">{t("dining.form.originLabel")}<select value={precision} onChange={event => {
        const choice = event.target.value;
        if (choice === "area" || choice === "precise" || choice === "none") setPrecision(choice);
      }} data-testid="friends-dining-precision"><option value="area">{t("dining.form.originArea")}</option>
        <option value="precise">{t("dining.form.originPrecise")}</option><option value="none">{t("dining.form.originNone")}</option></select></label>
      {precision !== "none" && <>
      <div className="friends-actions">
        <button type="button" onClick={locate} disabled={locating || busy} className="friends-button" data-testid="friends-dining-locate">
          {locating ? t("dining.action.locating") : t("dining.action.locate")}</button>
        {position && !coordinateText && <small role="status" data-testid="friends-dining-location-ready">{t("dining.status.locationReady")}</small>}
      </div>
      <label className="friends-field">{t("dining.form.coordinatesLabel")}<input placeholder={t("dining.form.coordinatesPlaceholder")} maxLength={48}
        value={coordinateText} onChange={event => setCoordinateText(event.target.value)} data-testid="friends-dining-coordinates" /></label>
      <label className="friends-field">{t("dining.form.distanceLabel")}<input required type="number" min={1} max={100} step="any" value={distance}
        onChange={event => setDistance(event.target.value)} data-testid="friends-dining-distance" /></label>
      </>}
      <small className="friends-muted">{t("dining.form.privacyNote")}</small>
      <button type="submit" disabled={busy || (precision !== "none" && !actualPosition)} className="friends-button primary"
        data-testid="friends-dining-submit">{t("dining.action.submit")}</button>
    </form>}
    {plan?.state === "collecting" && plan.submitted && !editing && <button type="button" disabled={busy} className="friends-button"
      onClick={() => setEditing(true)} data-testid="friends-dining-edit">{t("dining.action.edit")}</button>}
    {plan && pending && <button type="button" disabled={busy} className="friends-text" data-testid="friends-dining-withdraw"
      onClick={() => void call("dining-withdraw", { planId: plan.id })}>{owner ? t("dining.action.withdrawOwner") : t("dining.action.withdrawGuest")}</button>}
    {error && <p className="friends-error" role="alert" data-testid="friends-dining-error">{error}</p>}
  </details>;
}
