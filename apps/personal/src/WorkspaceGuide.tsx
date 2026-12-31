import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowRight, Check, Monitor, Search, Settings2, Sparkles, UserPlus, Users } from "lucide-react";
import guidePortrait from "@agentstudio/brand/assets/pile-in-bot.svg?no-inline";
import { api, key } from "./api";
import type { Bootstrap } from "./types";
import type { MatrixAction } from "./MatrixConversations";
import type { MatrixSnapshot } from "./matrix-contract";
import { ChatBubble } from "./ChatMessage";
import { GUIDE_NAME } from "../server/guide-name.mjs";
import "./workspace-guide.css";

export function useOfficialWelcome(eligible: boolean, snapshot: MatrixSnapshot | undefined, act: MatrixAction) {
  const room = eligible ? snapshot?.officialWelcomeRoom : undefined;
  const mxid = snapshot?.account?.mxid, deviceId = snapshot?.account?.deviceId;
  const roomId = room?.roomId;
  const scope = roomId && mxid && deviceId ? JSON.stringify([roomId, mxid, deviceId]) : undefined;
  const attempted = useRef<string | undefined>(undefined);
  const inFlight = useRef(new Set<string>());
  const [request, setRequest] = useState<{ scope: string; phase: "joining" | "failed" }>();
  const join = useCallback(async (retry = false) => {
    if (!scope || !mxid || !deviceId || inFlight.current.has(scope)) return;
    inFlight.current.add(scope);
    setRequest({ scope, phase: "joining" });
    try {
      await act({ action: "welcome-join", ...(retry && { retry: true as const }), expectedAccount: mxid, expectedDeviceId: deviceId });
      setRequest(current => current?.scope === scope ? undefined : current);
    } catch {
      setRequest(current => current?.scope === scope ? { scope, phase: "failed" } : current);
    } finally { inFlight.current.delete(scope); }
  }, [scope, mxid, deviceId, act]);
  const ready = snapshot?.state === "ready";
  useEffect(() => {
    if (!scope || !ready || room?.left || room?.cardSent || inFlight.current.has(scope)) return;
    const attempt = JSON.stringify([scope, room?.joined]);
    if (attempted.current === attempt) return;
    attempted.current = attempt;
    void join();
  }, [scope, ready, room?.left, room?.cardSent, room?.joined, request, join]);
  const phase = request?.scope === scope ? request?.phase : undefined;
  return room && !room.left ? { room, phase, retry: () => join(true) } : undefined;
}

export function OfficialWelcomeInvitation({ welcome, onOpen }: {
  welcome: ReturnType<typeof useOfficialWelcome>; onOpen(roomId: string): void;
}) {
  useI18n();
  if (!welcome || !welcome.room.joined && welcome.phase !== "failed") return null;
  const { room, phase, retry } = welcome;
  return <ChatBubble incoming label={GUIDE_NAME} testId="workspace-official-welcome">
    <p>{room.joined
      ? room.cardSent ? t("workdirs.guide.welcomeAdded", { group: t("timeline.officialGroupName") }) : t("workdirs.guide.welcomeInside", { group: t("timeline.officialGroupName") })
      : t("workdirs.guide.welcomeFailed", { group: t("timeline.officialGroupName") })}</p>
    {room.joined && <div className="roo-welcome-room">
      <Users size={20} aria-hidden="true" />
      <strong>{t("timeline.officialGroupName")}</strong>
      <button type="button" className="im-secondary" data-testid="workspace-official-welcome-open" onClick={() => onOpen(room.roomId)}>
        {t("workdirs.guide.openRoom")}<ArrowRight size={15} aria-hidden="true" />
      </button>
      {room.cardSent && <small>{t("workdirs.guide.cardSent")}</small>}
    </div>}
    {phase === "failed" && <button type="button" className="im-secondary" data-testid="workspace-official-welcome-retry" onClick={() => void retry()}>
      {t("workdirs.guide.retryConnect")}
    </button>}
  </ChatBubble>;
}

export function WorkspaceGuide({ data, onTemplate, onDiscover, onLocal, onConnect, onRoles, onSetup, onWorkspaces, onRefresh }: {
  data: Bootstrap; onTemplate: () => void; onDiscover: () => void; onLocal: () => void; onConnect: () => void; onRoles: () => void; onSetup: () => void; onWorkspaces?: () => void; onRefresh: () => Promise<void>;
}) {
  useI18n();
  const guide = data.workspace?.guide;
  const [name, setName] = useState(data.workspace?.displayName === "你" ? "" : data.workspace?.displayName || "");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const pending = useRef<{ name: string; clientId: string } | null>(null);
  if (!guide) return null;
  const finish = async () => {
    if (busy) return;
    setBusy(true); setError("");
    const ownerName = name.trim() || "你";
    if (pending.current?.name !== ownerName) pending.current = { name: ownerName, clientId: key() };
    try { await api("/workspace/onboarding", { action: "complete", ...pending.current }); await onRefresh(); }
    catch (e) { setError(e instanceof Error ? e.message : t("workdirs.guide.saveFailed")); }
    finally { setBusy(false); }
  };
  return <section className="kit-guide" data-testid="workspace-guide" aria-label={t("workdirs.guide.label")}>
    <div className="kit-guide-hero">
      <div className="kit-guide-copy">
        <h3>{t("workdirs.guide.heading")}</h3>
        <p className="kit-guide-reason" data-testid="workspace-guide-backend">{guide.reason}</p>
        <span className="kit-guide-status">{guide.agentId && guide.providerName ? t("workdirs.guide.selected", { name: guide.providerName }) : t("workdirs.guide.waitingAssistant")}</span>
      </div>
      <div className="kit-guide-table" aria-hidden="true">
        <span className="kit-guide-seat peach" />
        <span className="kit-guide-tabletop" />
        <span className="kit-guide-seat lilac" />
        <img className="kit-guide-seat portrait" src={guidePortrait} width="38" height="38" alt="" />
      </div>
    </div>
    {!data.workspace?.onboardingCompleted ? <form className="kit-guide-finish" onSubmit={event => { event.preventDefault(); void finish(); }}>
      <label>{t("workdirs.owner.nameLabel")}<input data-testid="workspace-owner-name" value={name} maxLength={80} placeholder={t("workdirs.owner.namePlaceholder")} autoComplete="nickname" onChange={event => setName(event.target.value)} disabled={busy} /></label>
      <button type="submit" data-testid="workspace-guide-finish" disabled={busy}>{busy ? t("mcp.saving") : t("workdirs.guide.ready")}<Check size={16} /></button>
    </form> : <p className="kit-guide-saved" data-testid="workspace-guide-completed"><Check size={14} />{t("workdirs.guide.saved")}</p>}
    {error && <p className="im-error" role="alert">{error}</p>}
    <div className="kit-guide-actions">
      <button type="button" onClick={onTemplate} data-testid="workspace-guide-template"><Sparkles size={19} /><span>{t("agentprofile.bot.explore")}<small>{t("agentprofile.bot.templateHint")}</small></span><ArrowRight size={16} /></button>
      <button type="button" onClick={onDiscover} data-testid="workspace-guide-discover"><Search size={19} /><span>{t("workdirs.guide.knowComputer")}<small>{t("workdirs.guide.knowComputerHint")}</small></span><ArrowRight size={16} /></button>
      <button type="button" onClick={onLocal} data-testid="workspace-guide-local"><UserPlus size={19} /><span>{t("workdirs.guide.addLocal")}<small>{t("workdirs.guide.addLocalHint")}</small></span><ArrowRight size={16} /></button>
      <button type="button" onClick={onConnect} data-testid="workspace-guide-connect"><Settings2 size={19} /><span>{t("workdirs.guide.connectPartner")}<small>{t("workdirs.guide.connectPartnerHint")}</small></span><ArrowRight size={16} /></button>
      <button type="button" onClick={onRoles} data-testid="workspace-guide-roles"><Sparkles size={19} /><span>{t("workdirs.guide.prepareRoles")}<small>{t("workdirs.guide.prepareRolesHint")}</small></span><ArrowRight size={16} /></button>
      {onWorkspaces && <button type="button" onClick={onWorkspaces} data-testid="im-owned-workspaces-open"><Monitor size={19} /><span>{t("profile.home.workspaceName")}<small>{t("workdirs.guide.workspacesHint")}</small></span><ArrowRight size={16} /></button>}
      <button type="button" onClick={onSetup} data-testid="workspace-guide-setup"><Users size={19} /><span>{t("workdirs.guide.setup")}<small>{t("workdirs.guide.setupHint")}</small></span><ArrowRight size={16} /></button>
    </div>
  </section>;
}
