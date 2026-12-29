import { GUIDE_NAME } from "../server/guide-name.mjs";
import { LocalGuide, useWelcomeRead } from "./WebGuide";
import { BotTemplate } from "./BotTemplate";
import { ConversationMore } from "./ConversationMore";
import { useConversationPages, useWarmInbox } from "./FriendsAccount";
import { agentPageKey } from "./friends-account-state";
import { useWarmFeedback, FeedbackPortrait, FeedbackAgent, feedbackContact, supportsFeedback } from "./FeedbackAgent";
import "./pinned-conversations.css";
import { InboxEmpty, type InboxRecovery } from "./InboxEmpty";
import { navigateFilters, useInboxMenu, useInboxRowFocus, usePinPress } from "./inbox-menu";
import { ForwardProvider } from "./MessageActions";
import { InboxSourceFilter, useInboxSourceFilter } from "./InboxSourceFilter";
import { ownedPreview, previewLabel, type InboxPreview } from "./inbox-preview";
import { DeviceChats, DeviceIcon } from "./DeviceChats";
import { useOwnedWorkspaceSendWorker } from "./use-owned-workspace-outbox";
import guidePortrait from "@agentstudio/brand/assets/pile-in-bot.svg?no-inline";
import { Avatar, friendPersonPortrait } from "./ContactAvatar";
import { SyncedAgentAvatar } from "./SyncedAgentAvatar";
import { sharedAgentPortrait } from "./SharedAgentProfile";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Archive, ArrowLeft, ArrowRight, BellOff, Bot, ChevronRight, Ellipsis, Inbox, Laptop, Mail, MessageCircle, Pin, Search, Settings2, Users, X } from "lucide-react";
import type { FriendsState } from "./Friends";
import { groupHints } from "./group-hints";
import type { FriendRoomSummary } from "./FriendsGroups";
import type { Person } from "./SocialProfile";
import { ErrorBoundary } from "./ErrorBoundary";
import { usePendingRefresh } from "./use-pending-action";
import { Brand } from "./WebBrand";
import { WebConversationOptions } from "./WebConversationOptions";
import { useConversationPreferences } from "./conversation-preferences";
import { useConversationReading } from "./conversation-reading";
import { useLocalFirst } from "./local-first-context";
import { useReceivedConversations } from "./use-received-conversations";
import { receivedAgentAccess } from "./received-agent-access";
import { receivedAgentResumeHref } from "./received-agent-resume";
import { rememberSharedConversationOpen } from "./shared-conversation-read";
import { useOwnedWorkspaceThreads } from "./use-owned-workspace-threads";
import { readFriendShareUrl } from "./friend-share-links";
import { pairedRunnerSummary, readPairedRunnerCatalog, runnerIdPattern, type PairedRunner } from "./paired-runner-api";
import { key } from "./api";
import { inboxTimeLabel } from "./peer-message-time";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { PILE_IN_AI_ID, readOwnedAgentSources, webAgentAction, webSessionChanged, type WebAgent } from "./web-agent-api";

const Friends = lazy(() => import("./Friends").then(module => ({ default: module.Friends })));
const PairedRunnerPanel = lazy(() => import("./PairedRunnerPanel").then(module => ({ default: module.PairedRunnerPanel })));
const WebAgentChat = lazy(() => import("./WebAgentChat").then(module => ({ default: module.WebAgentChat })));
const WebOwnedWorkspaceChat = lazy(() => import("./WebOwnedWorkspaceChat").then(module => ({ default: module.WebOwnedWorkspaceChat })));
// The other views are only reachable from the navigation, so their panels load when a reader opens them.
const WebFriendRequests = lazy(() => import("./WebFriendRequests").then(module => ({ default: module.WebFriendRequests })));
const CloudAgents = lazy(() => import("./CloudAgents").then(module => ({ default: module.CloudAgents })));
const WebOwnedAgentSources = lazy(() => import("./WebOwnedAgentSources").then(module => ({ default: module.WebOwnedAgentSources })));
const WebOwnedShares = lazy(() => import("./WebOwnedShares").then(module => ({ default: module.WebOwnedShares })));
const WebAccountSessions = lazy(() => import("./WebAccountSessions").then(module => ({ default: module.WebAccountSessions })));

const navigation = [
  { id: "chats", label: "webworkspace.nav.chats", icon: MessageCircle },
  { id: "requests", label: "webworkspace.nav.requests", icon: Inbox },
  { id: "contacts", label: "nav.contacts", icon: Users },
  { id: "agents", label: "chatlist.filter.agent", icon: Bot },
  { id: "settings", label: "webworkspace.nav.settings", icon: Settings2 },
] as const satisfies readonly { id: string; label: MessageId; icon: typeof MessageCircle }[];

type View = (typeof navigation)[number]["id"];
const destinationKinds = ["agent", "runner", "group", "person", "workspace", "community", "guide", "feedback"] as const;
type Destination = (typeof destinationKinds)[number];
type Route = { view: View; thread?: string; job?: string; fromInbox?: boolean; setup?: "computer" | "runner" } & Partial<Record<Destination, string>>;
type Catalog = { agents: WebAgent[] };
const newChats: Route = { view: "chats" };
const feedbackRoute: Route = { view: "chats", feedback: "pip" };
const welcomeRoute: Route = { view: "chats", community: "official" };
const guideRoute: Route = { view: "chats", guide: "usage" };
const officialAgentRoute: Route = { view: "chats", agent: PILE_IN_AI_ID };
const guideName = () => `${GUIDE_NAME} · ${t("webchat.hosted.guide")}`;
const builtinAgents: Route = { view: "agents" };
type WelcomeStatus = "joining" | "joined" | "left" | "retry";
const connectComputer: Route = { view: "agents", setup: "computer" };

function readRoute(): Route {
  const params = new URLSearchParams(location.search);
  const view = params.get("view");
  const setup = params.get("setup");
  if (view === "agents") return { view, setup: setup === "runner" || setup === "computer" ? setup : undefined };
  if (view === "requests" || view === "contacts" || view === "settings") return { view };
  for (const kind of destinationKinds) {
    const id = params.get(kind);
    if (kind === "runner" && id && params.has("job")) {
      const job = params.get("job") ?? "";
      if (!runnerIdPattern.test(id) || !runnerIdPattern.test(job) || params.getAll(kind).length !== 1 || params.getAll("job").length !== 1) {
        return { view: "chats", runner: "invalid" };
      }
      return { view: "chats", runner: id, job };
    }
    if (id && (kind !== "community" || id === "official") && (kind !== "guide" || id === "scout" || id === "usage")) return { view: "chats", [kind]: id,
      ...(kind === "workspace" && params.has("thread") && { thread: params.get("thread") ?? "", fromInbox: params.get("from") === "inbox" }) };
  }
  return newChats;
}

function routeHref(route: Route) {
  const params = new URLSearchParams();
  if (route.view !== "chats") {
    params.set("view", route.view);
    if (route.view === "agents" && route.setup) params.set("setup", route.setup);
  } else {
    const kind = destinationKinds.find(kind => route[kind]);
    if (kind) params.set(kind, route[kind]!);
    if (kind === "runner" && route.job) params.set("job", route.job);
    if (kind === "workspace" && route.thread !== undefined) {
      params.set("thread", route.thread);
      if (route.fromInbox) params.set("from", "inbox");
    }
  }
  return params.size ? `/app?${params}` : "/app";
}

function intercept(event: MouseEvent<HTMLAnchorElement>, route: Route, go: (route: Route) => void) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  go(route);
}

export function WebSignedWorkspace({ state, profile, onSessionChanged }: {
  state: FriendsState; profile: Person; onSessionChanged: () => void;
}) {
  useOwnedWorkspaceSendWorker(profile.code, state.origin);
  useI18n();
  const [route, setRoute] = useState(readRoute);
  const initialDestination = useRef(route === newChats);
  const canOpenWelcome = useCallback(() => initialDestination.current, []);
  const receivedResumePinned = useRef(false);
  if (state.receivedAgentResume === true) receivedResumePinned.current = true;
  const receivedAgentResume = receivedResumePinned.current ? true : state.receivedAgentResume;
  useEffect(() => {
    const move = () => { initialDestination.current = false; setRoute(readRoute()); };
    window.addEventListener("popstate", move);
    return () => window.removeEventListener("popstate", move);
  }, []);

  const go = useCallback((next: Route) => {
    initialDestination.current = false;
    const href = routeHref(next);
    if (`${location.pathname}${location.search}` !== href) history.pushState(null, "", href);
    setRoute(next);
  }, []);

  const workspaceRef = useRef<HTMLDivElement>(null);
  const focusedView = useRef(route.view);
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace || focusedView.current === route.view) return;
    focusedView.current = route.view;

    let managedHeading: HTMLElement | undefined;
    const focusHeading = () => {
      const heading = [...workspace.querySelectorAll<HTMLElement>(":is(main, aside) h1, .web-welcome h2")]
        .find(node => node.getClientRects().length > 0);
      if (!heading) return Boolean(workspace.querySelector(".web-view-error, .web-conversations[data-detail]"));
      const active = document.activeElement;
      if (!managedHeading || (heading !== managedHeading && (active === managedHeading || active === document.body))) {
        heading.focus({ preventScroll: true });
        if (document.activeElement === heading) managedHeading = heading;
      }
      return !workspace.querySelector(".web-conversations[data-loading]");
    };
    if (focusHeading()) return;
    // Suspense can mount the heading later. On mobile an empty inbox also replaces its heading with the guide's.
    const observer = new MutationObserver(() => {
      if (focusHeading()) observer.disconnect();
    });
    observer.observe(workspace, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-loading", "data-empty"] });
    return () => observer.disconnect();
  }, [route.view]);

  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState("");
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [runners, setRunners] = useState<PairedRunner[]>();
  const [runnerError, setRunnerError] = useState("");
  const { code } = profile;
  const { pending: reloading, refresh: reload, request: catalogRequest } = usePendingRefresh();
  const { pending: reloadingRunners, refresh: reloadRunners, request: runnerRequest } = usePendingRefresh();
  const inboxReloading = reloading || reloadingRunners;
  const reloadInbox = () => {
    if (inboxReloading) return;
    reload();
    reloadRunners();
  };
  const onRead = useCallback(() => setCatalogVersion(current => current + 1), []);
  const inboxOpen = route.view === "chats";
  const feedback = supportsFeedback(state.officialFeedback, location.origin);
  const welcomeOrigin = state.matrixWelcome ? state.matrixWebOrigin : undefined;

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let inFlight = false;
    const refresh = async (initial = false) => {
      if (controller.signal.aborted || (!initial && document.hidden) || inFlight) return;
      window.clearTimeout(timer);
      inFlight = true;
      try {
        const result = await webAgentAction<Catalog>(code, "list", {}, controller.signal);
        if (!controller.signal.aborted) { setCatalog(result); setError(""); }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (webSessionChanged(error)) { setCatalog(undefined); onSessionChanged(); }
        setError(t("webworkspace.error.remoteAgents"));
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) catalogRequest?.complete();
        if (!controller.signal.aborted && inboxOpen) timer = window.setTimeout(() => void refresh(), 8000);
      }
    };
    const wake = () => { if (inboxOpen) void refresh(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    void refresh(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [catalogRequest, catalogVersion, code, inboxOpen, onSessionChanged]);

  useEffect(() => {
    if (!inboxOpen) { runnerRequest?.complete(); return; }
    const controller = new AbortController();
    let timer: number | undefined;
    let inFlight = false;
    const refresh = async (initial = false) => {
      if (controller.signal.aborted || (!initial && document.hidden) || inFlight) return;
      window.clearTimeout(timer);
      inFlight = true;
      try {
        const result = await readPairedRunnerCatalog(code, controller.signal);
        if (!controller.signal.aborted) { setRunners(result); setRunnerError(""); }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (webSessionChanged(error)) { setRunners([]); onSessionChanged(); return; }
        setRunnerError(t("webworkspace.error.localAgents"));
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) {
          runnerRequest?.complete();
          timer = window.setTimeout(() => void refresh(), 12000);
        }
      }
    };
    const wake = () => { void refresh(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    void refresh(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [code, inboxOpen, onSessionChanged, runnerRequest]);

  const agents = catalog?.agents ?? [];
  const officialAgent = agents.find(agent => agent.id === PILE_IN_AI_ID && agent.hosted);
  const accountGuide = state.ownedAgentThreads?.threads.find(item => item.accountKind === "scout");
  const officialEntry: Route = officialAgent ? officialAgentRoute : accountGuide
    ? { view: "chats", workspace: `${accountGuide.sourceId}.${accountGuide.agentId}`, thread: accountGuide.id } : guideRoute;
  const people = [...new Map([
    ...(state.socialContacts ?? []).filter(contact => contact.canMessage).map(contact => [contact.person.code, contact.person] as const),
    ...state.relationships.filter(relationship => relationship.state === "accepted").map(relationship => [relationship.person.code, relationship.person] as const),
  ]).values()];
  // Opening the first friend or group conversation otherwise waits for the chat chunks. Warm them while the inbox is
  // idle, and only for an account that has one to open, so a new account does not download a chat it cannot start; a
  // refused chunk stays refused, because the view asks for it again when it is actually opened.
  const warmChat = people.length > 0 || (state.rooms ?? []).length > 0;
  useEffect(() => {
    if (!warmChat) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData || !navigator.onLine) return;
    const warm = () => { void import("./Friends").catch(() => {}); };
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(warm, { timeout: 2000 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(warm, 1200);
    return () => window.clearTimeout(timer);
  }, [warmChat]);

  return <div className="web-workspace" ref={workspaceRef} data-testid="web-workspace">
    <header className="web-topbar">
      <a className="web-home" href="/app" aria-label={t("webworkspace.home.label")} onClick={event => intercept(event, newChats, go)}><Brand /></a>
      <nav aria-label={t("webworkspace.nav.label")} className="web-nav" data-testid="web-workspace-nav">
        {navigation.map(({ id, label, icon: Icon }) => <a key={id} href={routeHref({ view: id })} onClick={event => intercept(event, { view: id }, go)}
          aria-current={route.view === id ? "page" : undefined} title={t(label)} data-testid={`web-nav-${id}`}>
          <Icon size={21} strokeWidth={1.75} aria-hidden="true" /><span>{t(label)}</span>
        </a>)}
      </nav>
      <a className="web-account-link" href={routeHref({ view: "settings" })} aria-label={t("webworkspace.account.label", { name: profile.name })}
        data-testid="web-account-profile-link" title={profile.name}
        onClick={event => intercept(event, { view: "settings" }, go)}>
        <Avatar contact={friendPersonPortrait(profile.code, profile.name)} size="small" /><strong>{profile.name}</strong>
      </a>
    </header>
    {(inboxOpen || welcomeOrigin) && <ErrorBoundary className="web-view-error" testId="web-view-error"
      message={t("webworkspace.error.inbox")}>
      <ConversationWorkspace feedback={feedback} feedbackAt={state.feedbackAt} feedbackPreview={state.feedbackPreview} route={route} profile={profile} visible={inboxOpen} welcomeOrigin={welcomeOrigin} officialAgent={officialAgent}
        agents={agents} people={people} rooms={state.rooms ?? []} devicePeers={state.devicePeers} friendInbox={state.friendInbox}
        conversationDraftPreviews={state.conversationDraftPreviews}
        receivedConversations={state.receivedConversations} receivedAgentResume={receivedAgentResume}
        receivedAgentExcerpt={state.receivedAgentExcerpt} ownedAgentThreads={state.ownedAgentThreads}
        accountWelcome={state.accountWelcome === true} welcomeSeen={state.welcomeSeen}
        runners={runners ?? []} loadingAgents={!catalog && !error} loadingRunners={!runners && !runnerError}
        error={error} runnerError={runnerError} go={go} canOpenWelcome={canOpenWelcome} onReload={reloadInbox} reloading={inboxReloading} onRead={onRead} onSessionChanged={onSessionChanged} />
    </ErrorBoundary>}
    {!inboxOpen && <ErrorBoundary key={route.view + (route.setup ?? "")} className="web-view-error" testId="web-view-error"
      message={t("webworkspace.error.view")}><Suspense fallback={<p className="web-view-loading" role="status">{t("webworkspace.loading.page")}</p>}>
    {route.view === "requests" && <WebFriendRequests actorCode={code} onSessionChanged={onSessionChanged} />}
    {route.view === "contacts" && <main className="web-page" data-testid="web-contacts">
      <div className="web-page-inner"><header className="web-page-header"><h1 tabIndex={-1}>{t("nav.contacts")}</h1></header>
        <Suspense fallback={<p className="web-view-loading" role="status">{t("webworkspace.loading.contacts")}</p>}>
          <Friends browser webWorkspace={{ onOpenChat: person => go({ view: "chats", person: person.code }), onOpenGroup: group => go({ view: "chats", group }) }} />
        </Suspense>
      </div>
    </main>}
    {route.view === "agents" && <main className="web-page" data-testid="web-agents">
      <div className="web-page-inner web-agent-page">
        <header className="web-page-header"><h1 tabIndex={-1}>{t("nav.agents")}</h1></header>
        <Suspense fallback={<p role="status">{t("webworkspace.loading.localAgents")}</p>}>
          <WebOwnedAgentSources actorCode={code} onSessionChanged={onSessionChanged}
            onOpenChat={(sourceId, agentId) => go({ view: "chats", workspace: `${sourceId}.${agentId}` })}>
            <div className="friends-panel web-runner-area">
              <PairedRunnerPanel deviceSetup
                initiallySetupOpen={route.setup === "runner"} accountScope={code}
                onOpenConversation={runner => go({ view: "chats", runner })} onSessionChanged={onSessionChanged} />
            </div>
          </WebOwnedAgentSources>
        </Suspense>
        <Suspense fallback={<p role="status">{t("webworkspace.loading.agents")}</p>}>
          <Friends browser agentsOnly receivedAgentResume={receivedAgentResume} />
          {state.cloudAgents && state.auth?.signedIn && <section className="friends-panel"><CloudAgents key={code} actor={code}
            friends={state.relationships.filter(item => item.state === "accepted").map(item => item.person)} /></section>}
        </Suspense>
        <section className="web-agent-catalog" aria-label={t("webworkspace.agents.builtin")}>
          <header><h2>{t("webworkspace.agents.builtin")}</h2></header>
          <ul>
            <li><a href={routeHref(officialEntry)} data-testid={officialAgent ? "web-pile-in-ai-agent" : "web-scout-agent"}
              onClick={event => intercept(event, officialEntry, go)}>
              <img className="web-official-scout" src={guidePortrait} width={36} height={36} alt="" />
              <span><strong>{officialAgent?.name ?? guideName()}</strong>{officialAgent && <small>{t("webchat.hosted.label")}</small>}</span><ChevronRight size={17} aria-hidden="true" />
            </a></li>
            {agents.filter(agent => agent.builtIn && agent.id !== officialAgent?.id).map(agent => <li key={agent.id}><a href={routeHref({ view: "chats", agent: agent.id })}
              data-testid="web-builtin-agent" data-agent-id={agent.id} onClick={event => intercept(event, { view: "chats", agent: agent.id }, go)}>
                <span className="web-identity"><Bot size={20} aria-hidden="true" /></span>
                <span><strong>{agent.name}</strong>{agent.description && <small>{agent.description}</small>}</span><ChevronRight size={17} aria-hidden="true" />
            </a></li>)}
          </ul>
        </section>
        <Suspense fallback={null}>
          {state.cardOwnedShares && <WebOwnedShares actorCode={code} revision={state.revision} onSessionChanged={onSessionChanged} />}
        </Suspense>
        <section className="web-agent-catalog" aria-label={t("webchat.chat.remote")}>
          <header><h2>{t("webchat.chat.remote")}</h2><button type="button" className="web-button" data-testid="web-agent-catalog-refresh"
            aria-disabled={reloading || undefined} aria-busy={reloading || undefined} onClick={reload}>{t("quicktools.action.refresh")}</button></header>
          {error && <p className="web-action-error" role="alert">{error}</p>}
          {!catalog && !error && <p role="status">{t("webworkspace.loading.agents")}</p>}
          {catalog && !agents.some(agent => !agent.builtIn) && <p>{t("webworkspace.agents.noRemote")}</p>}
          {agents.some(agent => !agent.builtIn) && <ul>{agents.filter(agent => !agent.builtIn).map(agent => <li key={agent.id}><a href={routeHref({ view: "chats", agent: agent.id })}
            data-testid="web-agent-open" data-agent-id={agent.id} onClick={event => intercept(event, { view: "chats", agent: agent.id }, go)}>
            <span className="web-identity"><Bot size={20} aria-hidden="true" /></span>
            <span><strong>{agent.name}</strong>{agent.description && <small>{agent.description}</small>}</span><ChevronRight size={17} aria-hidden="true" />
          </a></li>)}</ul>}
        </section>
      </div>
    </main>}
    {route.view === "settings" && <main className="web-page" data-testid="web-settings">
      <div className="web-page-inner"><header className="web-page-header"><h1 tabIndex={-1}>{t("webworkspace.settings.title")}</h1></header>
        {state.matrixWebOrigin && <section className="web-session-list">
          <header><h2>{t("webworkspace.settings.encrypted")}</h2><a className="web-button" href={state.matrixWebOrigin} target="_blank" rel="noopener noreferrer"
            data-testid="web-matrix-open">{t("webworkspace.settings.openMatrix")} <ArrowRight size={15} aria-hidden="true" /></a></header>
        </section>}
        <Suspense fallback={<p className="web-view-loading" role="status">{t("webworkspace.loading.account")}</p>}>
          <Friends browser accountOnly shareProfile webWorkspace={{}} />
          <WebAccountSessions actorCode={code} boundSessionRevocation={state.boundSessionRevocation} onSessionChanged={onSessionChanged} />
        </Suspense>
      </div>
    </main>}</Suspense></ErrorBoundary>}
  </div>;
}

type InboxRow = { id: string; name: string; groupHint?: string; description?: string; status?: string; unreadCount?: number; unread?: boolean;
  readSequence?: number; online?: boolean; symbol: ReactNode; preferenceKey?: string; href?: string; route?: Route;
  category?: "human" | "group" | "agent"; searchTerms?: string;
  lastAt?: number; sourceId?: string; preview?: InboxPreview | null; turnStatus?: string; draft?: string };
// A turn that has not finished says so in its row, the way a Telegram bot row shows that it is still typing.
const turnStateLabel: Record<string, MessageId> = { queued: "webworkspace.turn.queued", running: "webworkspace.turn.running", failed: "connections.run.failed", cancelled: "task.proposal.cancelled", unknown: "approvals.receipt.unknown" };
const inboxTitle = (row: InboxRow) => row.groupHint ? `${row.name} #${row.groupHint}` : row.name;

type InboxKind = Destination | "shared";

const officialWelcomeName = () => t("timeline.officialGroupName");

function WebWelcome({ owner, actorCode, go, onClose, feedback, onRead }: { actorCode: string; onRead(): void; feedback?: boolean; owner: string; go: (route: Route) => void; onClose?: () => void }) {
  const [template, setTemplate] = useState(false);
  const intro = (
    <div className="web-welcome-thread">
      <img className="web-roo-message-avatar" src={guidePortrait} width={34} height={34} alt="" />
      <div className="web-roo-message">
        <div className="web-roo-greeting">
          <strong>{t("webworkspace.welcome.greeting", { owner })}</strong>
          <p>{t(feedback ? "webworkspace.welcome.ask" : "webworkspace.welcome.intro")}</p>
        </div>
        <div className="web-roo-actions">
          <a className="web-roo-action" href={routeHref(connectComputer)} data-testid="web-welcome-connect"
            onClick={event => intercept(event, connectComputer, go)}>
            <span className="web-identity"><Laptop size={19} aria-hidden="true" /></span>
            <span><strong>{t("webworkspace.welcome.connect")}</strong><small>{t("webworkspace.welcome.platforms")}</small></span>
            <ChevronRight size={17} aria-hidden="true" />
          </a>
          <a className="web-roo-action" href={routeHref(welcomeRoute)} data-testid="web-welcome-group-open"
            onClick={event => intercept(event, welcomeRoute, go)}>
            <span className="web-identity"><Avatar group size="small" /></span>
            <span><strong>{officialWelcomeName()}</strong><small>{t("webworkspace.welcome.officialGroup")}</small></span>
            <ChevronRight size={17} aria-hidden="true" />
          </a>
          <a className="web-roo-action" href={routeHref(builtinAgents)} data-testid="web-welcome-agent-open"
            onClick={event => intercept(event, builtinAgents, go)}>
            <span className="web-identity"><Bot size={19} aria-hidden="true" /></span>
            <span><strong>{t("webworkspace.agents.builtin")}</strong></span><ChevronRight size={17} aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  );
  return <section className="web-welcome" aria-labelledby="web-welcome-title" data-testid="web-welcome" onPointerDown={onRead} onKeyDown={onRead}>
    <header className="web-welcome-header">
      {onClose && <button type="button" className="web-icon-button web-chat-back" aria-label={t("webchat.chat.back")} title={t("webchat.chat.back")}
        data-testid="web-guide-back" onClick={onClose}><ArrowLeft size={20} aria-hidden="true" /></button>}
      <img className="web-welcome-portrait" src={guidePortrait} width={36} height={36} alt="" />
      <h2 id="web-welcome-title" tabIndex={-1}>{guideName()}</h2>
      <button type="button" className="web-button" data-testid="web-bot-explore" onClick={() => setTemplate(true)}>{t("agentprofile.bot.explore")}</button>
    </header>
    {template && <BotTemplate onClose={() => setTemplate(false)} onFeedback={feedback ? () => go(feedbackRoute) : undefined}/>}
    {feedback ? <FeedbackAgent actorCode={actorCode} guide={intro} close={onClose ?? (() => go(newChats))} />
      : <LocalGuide intro={intro} />}
  </section>;
}

function ConversationWorkspace({ feedback, feedbackAt, feedbackPreview, route, profile, visible, welcomeOrigin, officialAgent, agents, people, rooms, devicePeers, friendInbox, conversationDraftPreviews, receivedConversations, receivedAgentResume, receivedAgentExcerpt, ownedAgentThreads, accountWelcome, welcomeSeen, runners, loadingAgents, loadingRunners, error, runnerError, go, canOpenWelcome, onReload, reloading, onRead, onSessionChanged }: {
  route: Route; profile: Person; visible: boolean; welcomeOrigin?: string; agents: WebAgent[]; people: Person[]; rooms: FriendRoomSummary[]; runners: PairedRunner[];
  accountWelcome?: boolean; welcomeSeen?: readonly string[];
  devicePeers?: FriendsState["devicePeers"];
  friendInbox?: FriendsState["friendInbox"];
  conversationDraftPreviews?: FriendsState["conversationDraftPreviews"];
  receivedConversations?: FriendsState["receivedConversations"];
  receivedAgentResume?: true;
  receivedAgentExcerpt?: true;
  ownedAgentThreads?: FriendsState["ownedAgentThreads"];
  feedback: boolean;
  feedbackAt?: number; feedbackPreview?: InboxPreview | null;
  officialAgent?: WebAgent;
  loadingAgents: boolean; loadingRunners: boolean; error: string; runnerError: string; go: (route: Route) => void;
  canOpenWelcome: () => boolean; onReload: () => void; reloading: boolean; onRead: () => void; onSessionChanged: () => void;
}) {
  useI18n();
  const retryProps = { onClick: onReload, "aria-busy": reloading || undefined, "aria-disabled": reloading || undefined };
  const [welcomeStatus, setWelcomeStatus] = useState<WelcomeStatus>("joining");
  const welcomeFrame = useRef<HTMLIFrameElement>(null);
  const welcomeRead = useWelcomeRead(profile.code, { supported: accountWelcome, seen: welcomeSeen });
  useEffect(() => {
    if (!welcomeOrigin) return;
    const read = (event: MessageEvent<unknown>) => {
      if (event.origin !== welcomeOrigin || event.source !== welcomeFrame.current?.contentWindow ||
          !event.data || typeof event.data !== "object" || !("type" in event.data) ||
          event.data.type !== "pile-in-official-welcome" || !("status" in event.data)) return;
      const { status } = event.data;
      if (status === "joining" || status === "joined" || status === "left" || status === "retry") setWelcomeStatus(status);
    };
    window.addEventListener("message", read);
    return () => window.removeEventListener("message", read);
  }, [welcomeOrigin]);
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const toggleMore = useInboxMenu();
  const pinPress = usePinPress();
  const [scope, setScope] = useState<"all" | "human" | "agent" | "group">("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const organization = useConversationPreferences(profile.code);
  const reading = useConversationReading(profile.code);
  const localFirst = useLocalFirst();
  const effectiveInbox = localFirst?.overlay.friendInbox ?? friendInbox;
  const pendingReadOpen = useRef<{ key: string; ready: () => Promise<boolean> }>(undefined);
  const pendingWelcome = useRef<string>(undefined);
  const inboxRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rowFocus = useInboxRowFocus(inboxRef, searchRef);
  const recoverInbox = (action: InboxRecovery) => {
    sourceFilter.select();
    setScope("all");
    setUnreadOnly(false);
    if (action === "reset") { setQuery(""); setArchived(false); }
    searchRef.current?.focus();
  };
  // Moving focus never opens a chat or changes its read receipt. Menus, shortcuts
  // and input methods handle their own keys, and the native links handle Enter.
  const moveInboxFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const fromSearch = event.target === searchRef.current;
    if (!fromSearch && !(event.target instanceof HTMLAnchorElement)) return;
    if (event.key === "Escape") {
      if (fromSearch && !query) return;
      event.preventDefault();
      if (fromSearch) setQuery("");
      else searchRef.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>(".web-inbox-row > a[href]"));
    if (!rows.length) return;
    const current = rows.findIndex(row => row === event.target);
    if (current === -1 && !fromSearch) return;
    event.preventDefault();
    if (event.key === "ArrowDown") rows[Math.min(current + 1, rows.length - 1)]?.focus();
    else if (current === 0) searchRef.current?.focus();
    else rows[current === -1 ? rows.length - 1 : current - 1]?.focus();
  };
  const detailRef = useRef<HTMLDivElement>(null);
  const openedRow = useRef<HTMLAnchorElement | null>(null);
  const conversationReady = useCallback((key: string) => {
    const claim = pendingWelcome.current;
    if (claim && key === `agent/${PILE_IN_AI_ID}`) {
      pendingWelcome.current = undefined;
      void webAgentAction(profile.code, "welcome-seen", { agentId: PILE_IN_AI_ID, clientId: claim }).catch(error => {
        if (webSessionChanged(error)) onSessionChanged();
      });
    }
    const pending = pendingReadOpen.current;
    if (pending?.key !== key) return;
    pendingReadOpen.current = undefined;
    void pending.ready();
  }, [profile.code, onSessionChanged]);
  const shared = useReceivedConversations(profile.code, receivedConversations);
  const owned = useOwnedWorkspaceThreads(profile.code, ownedAgentThreads);
  const sourceFilter = useInboxSourceFilter(profile.code, owned.threads, devicePeers);
  const preferenceFor = (row: InboxRow) => row.preferenceKey ? organization.preferences?.get(row.preferenceKey) : undefined;
  const readKey = (kind: InboxKind, row: InboxRow) => {
    const key = kind === "agent" ? `agent/${row.id}` : row.preferenceKey;
    return reading.available(key) ? key : undefined;
  };
  const manualUnread = (kind: InboxKind, row: InboxRow) => reading.read(readKey(kind, row))?.manualUnread === true;
  const hasUnread = (kind: InboxKind, row: InboxRow) => Boolean(row.unread || row.unreadCount || manualUnread(kind, row));
  const term = query.trim().toLocaleLowerCase();
  const listedAgent = agents.find(agent => agent.id === route.agent);
  const officialSelection = route.guide === "scout" || route.agent === PILE_IN_AI_ID && (!listedAgent || Boolean(listedAgent.hosted));
  const pages = useConversationPages(profile.code);
  const recentAgents = JSON.stringify(agents.filter(row => row.lastTurn)
    .sort((a, b) => b.lastTurn!.at - a.lastTurn!.at).slice(0, 3).map(row => [row.id, row.hosted?.version]));
  useEffect(() => {
    if (!visible || !pages || document.hidden) return;
    let stopped = false;
    void (async () => {
      for (const entry of JSON.parse(recentAgents) as [string, string | null][]) {
        if (stopped || document.hidden) return;
        const key = agentPageKey(...entry);
        if (!pages.peek(key)) await pages.read(key, () => webAgentAction(profile.code, "chat", { agentId: entry[0] })).catch(() => {});
      }
    })();
    return () => { stopped = true; };
  }, [visible, profile.code, pages, recentAgents]);
  useWarmInbox();
  useWarmFeedback(feedback ? profile.code : undefined);
  useEffect(() => {
    if (!visible) return;
    if (people.length || rooms.length) void import("./Friends").catch(() => {});
    if (agents.length || officialAgent) void import("./WebAgentChat").catch(() => {});
    if (runners.length) void import("./PairedRunnerPanel").catch(() => {});
  }, [visible, people.length, rooms.length, agents.length, officialAgent, runners.length]);
  const agent = route.guide === "scout" ? officialAgent : listedAgent;
  const person = people.find(person => person.code === route.person) ?? devicePeers?.find(peer => peer.code === route.person);
  const [, workspaceSource, workspaceAgent] = route.workspace?.match(/^([A-Za-z0-9_-]{1,128})\.([A-Za-z0-9_-]{1,128})$/) ?? [];
  // A directory link has no thread parameter. Pair the matched history version with its own thread ID.
  const workspaceEntry = owned.threads.find(item => item.sourceId === workspaceSource && item.agentId === workspaceAgent &&
    (!route.thread || item.id === route.thread));
  const workspaceThread = route.thread ?? workspaceEntry?.id;
  const hasSelection = destinationKinds.some(kind => route[kind]);
  const groupOpen = Boolean(route.group) && rooms.some(room => room.id === route.group);
  // The inbox only lists 100 runners. For a read-only task link, the account-
  // scoped chat lookup decides whether older history is still accessible.
  const runnerListed = runners.some(runner => runner.id === route.runner);
  const runnerOpen = runnerIdPattern.test(route.runner ?? "") && (route.job
    ? runnerIdPattern.test(route.job) : loadingRunners || Boolean(runnerError) || runnerListed);
  const back = () => { pendingReadOpen.current = undefined; go(newChats); };
  const selection = hasSelection ? routeHref(route) : "";
  const settledSelection = useRef("");
  // The inbox stays mounted while a conversation opens, so the reader keeps their filters, their scroll and their
  // place. A narrow layout hides the inbox instead, so focus moves into the conversation and back to the row.
  useEffect(() => {
    if (settledSelection.current === selection) return;
    settledSelection.current = selection;
    let frame = 0;
    const deadline = performance.now() + 2000;
    const attempt = () => {
      const inbox = inboxRef.current;
      const detail = detailRef.current;
      const inboxVisible = Boolean(inbox && inbox.getClientRects().length > 0);
      const active = document.activeElement;
      if (selection) {
        if (inboxVisible) return;
        if (detail && detail.getClientRects().length > 0) {
          detail.focus({ preventScroll: true });
          if (document.activeElement === detail) return;
        }
      } else {
        // Only take over when the control the reader used is gone; a link they activated keeps its focus.
        if (active && active !== document.body && active.isConnected && active.getClientRects().length > 0) return;
        if (!inboxVisible) return;
        const row = openedRow.current;
        const target = row && row.isConnected && row.getClientRects().length > 0 ? row : inbox?.querySelector<HTMLElement>("h1");
        if (target) {
          target.focus({ preventScroll: true });
          if (document.activeElement === target) return;
        }
      }
      if (performance.now() < deadline) frame = requestAnimationFrame(attempt);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [selection]);
  const openGroup = (group: string) => go({ view: "chats", group });
  const unreadPeople = new Set(effectiveInbox?.direct.filter(item => item.unread).map(item => item.code));
  const directInbox = new Map((effectiveInbox?.direct ?? []).map(item => [item.code, item]));
  const hints = groupHints(rooms);
  const unreadGroups = new Set(effectiveInbox?.groupUnread);
  const deviceBot = owned.threads.some(item => item.accountKind === "scout");
  const deviceBotTitle = (title: string) => {
    const name = title === "Scout" ? GUIDE_NAME : title;
    return officialAgent ? `${name} · ${t("devices.chats.title")}` : name;
  };
  const listed: { kind: InboxKind; title: MessageId; rows: InboxRow[] }[] = [
    { kind: "agent", title: "webchat.chat.remote", rows: agents.filter(agent => agent.id !== officialAgent?.id && (!agent.builtIn || agent.readSequence))
      .map(agent => ({ ...agent, symbol: <Bot size={19} aria-hidden="true" />, lastAt: agent.lastTurn?.at,
        preview: agent.lastTurn && { kind: "text" as const, text: agent.lastTurn.text, mine: agent.lastTurn.mine },
        turnStatus: agent.lastTurn?.status })) },
    { kind: "runner", title: "runner.title", rows: runners.map(runner => ({ id: runner.id, name: runner.name, description: pairedRunnerSummary(runner),
      status: runner.status, lastAt: runner.lastTurn ? Date.parse(runner.lastTurn.at) : undefined,
      turnStatus: runner.lastTurn?.status, symbol: <Laptop size={19} aria-hidden="true" /> })) },
    { kind: "workspace", title: "profile.home.workspaceName", rows: owned.threads.map(item => ({
      id: item.id, name: item.accountKind === "scout" ? deviceBotTitle(item.title) : item.title, lastAt: item.updatedAt, sourceId: item.accountKind === "scout" ? undefined : item.sourceId, preview: ownedPreview(item.preview),
      category: item.accountKind === "human" || item.accountKind === "group" ? item.accountKind : "agent",
      preferenceKey: `workspace/${item.sourceId}/${item.id}`, status: item.online ? "online" : "offline", online: item.online,
      readSequence: item.readSequence,
      unreadCount: reading.unreadCount(`workspace/${item.sourceId}/${item.id}`, item.readSequence, item.readBaseline),
      route: { view: "chats", workspace: `${item.sourceId}.${item.agentId}`, thread: item.id, fromInbox: true },
      symbol: item.accountKind === "scout" ? <img className="web-official-scout" src={guidePortrait} alt="" /> : item.accountKind === "group" ? <Avatar group size="small" members={item.avatarMembers?.map(code => friendPersonPortrait(code === profile.code ? "self" : code))} /> : item.appearance ? <SyncedAgentAvatar name={item.title} appearance={item.appearance} actorCode={profile.code}
        sourceId={item.sourceId} agentId={item.agentId} size="small" /> : <Bot size={19} aria-hidden="true" />,
    })) },
    { kind: "group", title: "friends.groups.title", rows: rooms.map(room => ({ id: room.id, name: room.title, groupHint: hints.get(room.id),
      preferenceKey: room.membership === "joined" ? `group/${room.id}` : undefined,
      description: room.membership === "invited" ? t("webworkspace.row.invited") : undefined, status: room.membership,
      unread: room.membership === "joined" && unreadGroups.has(room.id), lastAt: room.lastMessageAt, preview: room.preview,
      symbol: <Avatar group members={room.avatarMembers?.map(code => friendPersonPortrait(code === profile.code ? "self" : code))} size="small" /> })) },
    { kind: "person", title: "nav.contacts", rows: [
      ...(devicePeers ?? []).filter(peer => peer.lastMessageAt !== undefined || peer.unread).map(peer => ({
        id: peer.code, sourceId: sourceFilter.peerIds.get(peer.code), online: peer.online, preferenceKey: peer.preferenceKey, name: peer.name, unread: peer.unread, lastAt: peer.lastMessageAt, preview: peer.preview,
        symbol: <DeviceIcon kind={peer.kind} />,
      })),
      ...people.map(person => ({ id: person.code, name: person.name,
      preferenceKey: `direct/${person.code}`,
      unread: unreadPeople.has(person.code), lastAt: directInbox.get(person.code)?.lastMessageAt,
      preview: directInbox.get(person.code)?.preview,
      symbol: <Avatar contact={friendPersonPortrait(person.code, person.name)} size="small" /> }))] },
    { kind: "shared", title: "webworkspace.section.shared", rows: shared.chats.flatMap(item => {
      const link = readFriendShareUrl(item.url, location.origin);
      if (link?.kind !== "card") return [];
      const { action } = receivedAgentAccess(item, Date.now());
      const href = receivedAgentResumeHref(item.conversationId, action, item.url, receivedAgentResume);
      if (!href) return [];
      return [{ id: item.conversationId, name: item.agent.name, searchTerms: item.owner.name, lastAt: item.conversationUpdatedAt ?? item.createdAt, preview: item.preview, href, readSequence: item.readSequence,
        unread: (reading.unreadCount(`shared/${item.conversationId}`, item.readSequence, item.readBaseline) ?? 0) > 0,
        preferenceKey: `shared/${item.conversationId}`, symbol: <Avatar contact={sharedAgentPortrait(item.agent)} size="small" /> }];
    }) },
  ];
  // A row looks its draft up under the same key the composer writes it to, so the list shows what the reader left
  // unsent without asking every conversation for its body.
  const hasConversations = listed.some(section => section.rows.length > 0);
  const showGuideByDefault = !loadingAgents && !loadingRunners && !error && !runnerError && !hasConversations;
  // Keep the initial guide mounted while its first send creates the support conversation.
  const [returningToSupport] = useState(Boolean(feedbackAt));
  const [engagedGuide, setEngagedGuide] = useState(false);
  const emptyInbox = engagedGuide || (!officialAgent && !returningToSupport && showGuideByDefault);
  useEffect(() => {
    if (hasSelection || !visible) setEngagedGuide(false);
  }, [hasSelection, visible]);
  const welcomePreview = (text: string) => ({ kind: "text" as const, text, mine: false });
  const firstVisit = showGuideByDefault && !deviceBot;
  const guideUnread = firstVisit && !feedbackAt && !welcomeRead.guide;
  const joined = Boolean(welcomeOrigin && welcomeStatus === "joined");
  const communityUnread = firstVisit && joined && !welcomeRead.community;
  useEffect(() => {
    if (!visible || !route.community || !joined) return;
    const acknowledge = () => { if (!document.hidden) welcomeRead.mark("community"); };
    acknowledge();
    document.addEventListener("visibilitychange", acknowledge);
    return () => document.removeEventListener("visibilitychange", acknowledge);
  }, [visible, route.community, joined, welcomeRead.mark]);
  const guide = <WebWelcome feedback={feedback} actorCode={profile.code} owner={profile.name} go={go}
    onRead={() => {
      if (!hasSelection) setEngagedGuide(true);
      if (!welcomeRead.guide) welcomeRead.mark("guide");
    }} onClose={hasSelection ? back : undefined} />;
  const scout = <img className="web-official-scout" src={guidePortrait} width={36} height={36} alt="" />;
  // These entries use the same timeline and filters. Empty rows carry no synthetic timestamp.
  if (officialAgent) listed.push({ kind: "agent", title: "chatlist.filter.agent", rows: [{
    ...officialAgent, name: deviceBot ? `${GUIDE_NAME} · ${t("webchat.hosted.label")}` : GUIDE_NAME,
    description: undefined, symbol: scout, lastAt: officialAgent.lastTurn?.at,
    preview: officialAgent.lastTurn ? { kind: "text", text: officialAgent.lastTurn.text, mine: officialAgent.lastTurn.mine }
      : officialAgent.hosted?.firstVisit ? welcomePreview(t("webchat.empty.intro", { name: officialAgent.name })) : undefined,
    unreadCount: officialAgent.unreadCount || (guideUnread && officialAgent.hosted?.firstVisit && !officialAgent.lastTurn ? 1 : 0),
    turnStatus: officialAgent.lastTurn?.status,
  }] });
  else if (!deviceBot && !(feedback && feedbackAt)) listed.push({ kind: "guide", title: "chatlist.filter.agent", rows: [{
    id: "usage", name: guideName(), symbol: scout, route: guideRoute, unreadCount: guideUnread ? 1 : 0,
    preview: welcomePreview(t("webworkspace.welcome.greeting", { owner: profile.name })),
  }] });
  if (!emptyInbox || joined || feedback) listed.push({ kind: "community", title: "chatlist.filter.group", rows: [{
    id: "official", name: officialWelcomeName(), route: welcomeRoute, symbol: <Avatar group size="small" />,
    unreadCount: communityUnread ? 1 : 0,
    preview: joined ? welcomePreview(t("webworkspace.welcome.community")) : undefined,
    preferenceKey: welcomeOrigin ? "service/community" : undefined,
  }] });
  if (feedback && feedbackAt) listed.push({ kind: "feedback", title: "chatlist.filter.agent", rows: [{
    id: "pip", name: feedbackContact.name, route: feedbackRoute, symbol: <FeedbackPortrait />, preferenceKey: "service/pip", lastAt: feedbackAt || undefined, preview: feedbackPreview,
  }] });
  const hostedWelcomeEligible = Boolean(officialAgent?.hosted?.firstVisit && officialAgent.hosted.state === "ready");
  const hasPairedRuntime = runners.some(runner => !runner.revoked && runner.status !== "revoked");
  const hasStartedConversation = Boolean(officialAgent?.readSequence || effectiveInbox?.direct.length || devicePeers?.some(p => p.lastMessageAt) || rooms.length ||
    owned.threads.length || shared.chats.length || agents.some(agent => agent.readSequence));
  useEffect(() => {
    const canOpen = () => canOpenWelcome() && !inboxRef.current?.contains(document.activeElement);
    if (!hostedWelcomeEligible || !visible || hasSelection || hasStartedConversation || hasPairedRuntime ||
        loadingAgents || loadingRunners || runnerError || !canOpen()) return;
    const controller = new AbortController();
    const clientId = key();
    const open = async () => {
      const sources = await readOwnedAgentSources(profile.code, controller.signal);
      if (sources.length || controller.signal.aborted || !canOpen()) return;
      const { claimed } = await webAgentAction<{ claimed: boolean }>(profile.code, "welcome-claim", {
        agentId: PILE_IN_AI_ID, clientId,
      }, controller.signal);
      if (!claimed || controller.signal.aborted || !canOpen()) return;
      pendingWelcome.current = clientId;
      go(officialAgentRoute);
    };
    void open().catch(error => {
      if (!controller.signal.aborted && webSessionChanged(error)) onSessionChanged();
    });
    return () => controller.abort();
  }, [hostedWelcomeEligible, visible, hasSelection, hasStartedConversation, hasPairedRuntime, loadingAgents, loadingRunners,
    runnerError, canOpenWelcome, profile.code, go, onSessionChanged]);
  const category = (kind: InboxKind) => kind === "person" ? "human"
    : kind === "group" || kind === "community" ? "group" : "agent";
  const matchesSearch = (kind: InboxKind, row: InboxRow) =>
    archived === Boolean(preferenceFor(row)?.archived) && (!term ||
      [inboxTitle(row), row.description, row.searchTerms, row.sourceId && sourceFilter.sources.get(row.sourceId),
        kind === "feedback" ? "产品反馈 產品回饋 Feedback フィードバック" : kind === "guide" ? "Scout" : ""]
        .join(" ").toLocaleLowerCase().includes(term));
  const matches = listed.map(section => ({ ...section, rows: section.rows
    .filter(row => (scope === "all" || (row.category ?? category(section.kind)) === scope) &&
      (!sourceFilter.id || sourceFilter.id === row.sourceId) && (!unreadOnly || hasUnread(section.kind, row)) &&
      matchesSearch(section.kind, row))
    .map(row => ({ ...row, draft: row.preferenceKey ? conversationDraftPreviews?.[row.preferenceKey] : undefined })),
  }));
  const pinned = matches.flatMap(({ kind, rows }) => rows.filter(row => preferenceFor(row)?.pinned).map(row => ({ kind, row })));
  const compare = (a: { row: InboxRow }, b: { row: InboxRow }) =>
    organization.compare(a.row.preferenceKey, b.row.preferenceKey, a.row.lastAt, b.row.lastAt);
  if (organization.ordered) pinned.sort(compare);
  const dialogs = matches.flatMap(({ kind, rows }) => rows.filter(row =>
    !preferenceFor(row)?.pinned).map(row => ({ kind, row }))).sort((a,b) => organization.ordered ? compare(a,b) :
      Number(Boolean(b.row.draft)) - Number(Boolean(a.row.draft)) || (b.row.lastAt ?? 0) - (a.row.lastAt ?? 0));
  const noMatches = pinned.length === 0 && dialogs.length === 0 &&
    !loadingAgents && !loadingRunners && !owned.loading && !shared.loading && !error && !runnerError && !owned.error && !shared.error;
  const filterActive = Boolean(term || unreadOnly || archived || sourceFilter.id || scope !== "all");
  const renderRow = (kind: InboxKind, row: InboxRow, pinIndex?: number) => {
    const compact = pinIndex !== undefined && !filterActive;
    // The first answer promotes the guide row to support. Keep its live composer on repeated clicks.
    const guideOpen = Boolean(route.guide || (!hasSelection && emptyInbox));
    const guideRow = kind === "guide" || (kind === "feedback" && !officialAgent && !deviceBot && guideOpen);
    const next: Route | undefined = kind === "shared" ? undefined : guideRow && guideOpen ? (route.guide ? route : guideRoute)
      : row.route ?? { view: "chats", [kind]: row.id };
    const official = kind === "agent" && row.id === officialAgent?.id;
    const active = guideRow ? guideOpen : official ? officialSelection
      : kind === "workspace" ? route.workspace === next?.workspace && workspaceThread === row.id
      : kind !== "shared" && route[kind] === row.id;
    const preference = preferenceFor(row);
    const key = readKey(kind, row);
    const marked = manualUnread(kind, row);
    // The newest message stays on the row even when the reader left words unsent: an unread row has to keep saying
    // what arrived, so a draft adds its own line under the preview instead of replacing it.
    const indexed = kind === "workspace" || kind === "shared";
    // A room in the isolated Matrix frame and service shortcuts have no local history to classify.
    const shortcut = kind === "community" || kind === "guide" || kind === "feedback" && !row.lastAt;
    const unavailable = (indexed || !!row.lastAt) && row.preview === undefined;
    const second = previewLabel(row.preview, kind === "person" ? location.origin : undefined) || (shortcut ? undefined
      : kind === "runner" || kind === "group" && row.status === "invited" ? row.description
      : t(unavailable ? "chatlist.preview.unavailable" : "chatlist.preview.empty"));
    const label = inboxTitle(row);
    const name = compact && row.online !== undefined
      ? [label, t(row.online ? "contacts.presence.online" : "contacts.presence.offline")].join(t("common.separator")) : label;
    const messageAt = indexed ? row.preview?.at : row.preview || kind === "runner" ? row.lastAt : undefined;
    const timeLabel = messageAt ? inboxTimeLabel(messageAt) : "";
    const stateId = kind === "runner" && row.turnStatus === "completed" ? "timeline.run.completed"
      : kind === "runner" && row.turnStatus === "cancelling" ? "runner.turn.cancelling"
      : row.turnStatus ? turnStateLabel[row.turnStatus] : undefined;
    const stateLabel = stateId ? t(stateId) : undefined;
    const separator = t("common.separator");
    const unreadBadge = row.unreadCount
      ? <span className="web-unread-badge" data-testid="web-agent-unread"
          aria-label={t("nav.unread", { count: row.unreadCount })}>{row.unreadCount > 99 ? "99+" : row.unreadCount}</span>
      : row.unread || marked ? <span className="web-friends-unread-dot" aria-hidden="true"
          data-testid={row.unread ? "web-friends-unread" : "web-manual-unread"} /> : null;
    const openOptions = (element: HTMLElement) => {
      const options = element.querySelector<HTMLDetailsElement>(":scope > details");
      if (!options) return false;
      options.open = true;
      (options.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? options.querySelector("summary"))?.focus();
      return true;
    };
    return <li key={row.preferenceKey ?? kind + "/" + row.id} className="web-inbox-row" data-testid="web-conversation-row"
      onContextMenu={event => { if (openOptions(event.currentTarget)) event.preventDefault(); }}
      onKeyDown={event => {
        if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) && openOptions(event.currentTarget)) event.preventDefault();
      }}><a href={next ? routeHref(next) : row.href} data-testid={kind === "feedback" ? "feedback-contact" :
        kind === "community" ? "web-official-welcome-link" : kind === "guide" ? "web-scout-conversation" :
        official ? "web-pile-in-ai-conversation" : `web-${kind === "person" ? "friend" : kind}-conversation`}
      data-membership={kind === "community" ? welcomeStatus : undefined}
      data-agent-id={kind === "agent" || kind === "feedback" ? row.id : undefined} data-group-id={kind === "group" ? row.id : undefined}
      data-runner-id={kind === "runner" ? row.id : undefined} data-status={row.status}
      data-thread-id={kind === "workspace" ? row.id : undefined} title={compact ? name : undefined}
      {...(compact && pinPress(anchor => { if (anchor.parentElement) openOptions(anchor.parentElement); }))}
      aria-label={compact || row.unread || row.unreadCount || marked || preference?.muted ? `${name}${second ? `${separator}${second}` : ""}${timeLabel ? `${separator}${timeLabel}` : ""}${stateLabel ? `${separator}${stateLabel}` : ""}${row.unreadCount ? `${separator}${t("nav.unread", { count: row.unreadCount })}` : row.unread ? `${separator}${t("chatlist.row.unread")}` : ""}${marked ? `${separator}${t("chatlist.row.markedUnread")}` : ""}${preference?.muted ? `${separator}${t("chatlist.row.muted")}` : ""}${row.draft ? `${separator}${t("webworkspace.row.draft", { draft: row.draft })}` : ""}` : undefined}
      aria-current={active ? "page" : undefined} onClick={event => {
        if (next) {
          if (!event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.button === 0) {
            if (kind === "guide" || official) welcomeRead.mark("guide");
            openedRow.current = event.currentTarget;
          }
          intercept(event, next, destination => {
            if (!active) {
              const ready = reading.prepareOpen(key);
              pendingReadOpen.current = key && ready ? { key, ready } : undefined;
            }
            go(destination);
          });
        } else if (row.href && marked && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.button === 0) {
          const version = reading.read(key)?.version;
          if (version) rememberSharedConversationOpen(row.id, version);
        }
      }}>
      <span className={`web-identity${kind === "person" ? " web-person-mark" : ""}`} aria-hidden="true">{row.symbol}
        {compact && unreadBadge}
        {compact && kind === "group" && <span className="web-pin-group" data-testid="web-pin-group"><Users size={12} /></span>}
        {compact && row.online !== undefined && <span className="pin-presence" data-online={row.online} />}
      </span>
      <span className="web-inbox-body"><span className="web-inbox-title"><strong>{row.name}</strong>
        {row.groupHint && <span className="web-group-hint" data-testid="web-group-hint">#{row.groupHint}</span>}
        {preference?.pinned && <Pin size={13} aria-label={t("chatlist.filter.pinned")} data-testid="web-chat-pinned" />}
        {preference?.muted && <BellOff size={13} aria-hidden="true" data-testid="web-chat-muted" />}
        {!compact && unreadBadge}
        {stateLabel && <span className="web-inbox-state" data-testid="web-conversation-state">{stateLabel}</span>}</span>
        {second && <small data-testid={row.preview ? "web-conversation-preview" : undefined}>{second}</small>}
        {row.draft && <small className="web-inbox-draft" data-testid="web-conversation-draft">{t("webworkspace.row.draft", { draft: row.draft })}</small>}</span>
      {!compact && messageAt !== undefined && !!timeLabel && <time className="web-inbox-time" data-testid="web-conversation-time"
        dateTime={Number.isFinite(new Date(messageAt).getTime()) ? new Date(messageAt).toISOString() : undefined}>{timeLabel}</time>}
    </a><WebConversationOptions organization={organization} conversation={row.preferenceKey} title={label}
      earlier={organization.ordered && pinIndex !== undefined ? pinned[pinIndex - 1]?.row.preferenceKey : undefined}
      later={organization.ordered && pinIndex !== undefined ? pinned[pinIndex + 1]?.row.preferenceKey : undefined}
      reading={key ? { unread: hasUnread(kind, row), pending: reading.pending.has(key), toggle: () => {
        void reading.mark(key, !hasUnread(kind, row), row.readSequence).then(saved => {
          if (saved && kind === "agent") onRead();
        });
      } } : undefined} /></li>;
  };

  return <ForwardProvider scope={profile.code}
    current={!visible ? undefined : person ? "direct/" + person.code : route.group ? "group/" + route.group :
      workspaceEntry && workspaceThread ? `workspace/${workspaceEntry.sourceId}/${workspaceThread}` :
      route.runner ? "runner/" + route.runner : agent ? "agent/" + agent.id : undefined}
    targets={[
      ...owned.threads.map(item => ({ key: `workspace/${item.sourceId}/${item.id}`, title: item.title + " · " + item.sourceName,
        open: () => go({ view: "chats", workspace: `${item.sourceId}.${item.agentId}`, thread: item.id, fromInbox: true }) })),
      ...agents.map(item => ({ key: "agent/" + item.id, title: "Agent · " + item.name, open: () => go({ view: "chats", agent: item.id }) })),
      ...[...people, ...devicePeers ?? []].map(item => ({ key: "direct/" + item.code, title: item.code.startsWith("DV-") ? item.name : item.name + " · " + item.code, open: () => go({ view: "chats", person: item.code }) })),
      ...rooms.filter(room => room.membership === "joined").map(room => ({ key: "group/" + room.id, title: t("friends.groups.title") + " · " + room.title, open: () => openGroup(room.id) })),
      ...runners.filter(item => !item.revoked).map(item => ({ key: "runner/" + item.id, title: t("runner.title") + " · " + item.name, open: () => go({ view: "chats", runner: item.id }) })),
    ]}><main className="web-conversations" hidden={!visible} data-detail={hasSelection || undefined} data-empty={emptyInbox && !welcomeOrigin && !devicePeers?.length || undefined}
    data-loading={loadingAgents || loadingRunners || undefined} data-testid="web-conversations">
    <aside className="web-inbox" ref={inboxRef} {...rowFocus} onKeyDown={moveInboxFocus} aria-label={archived ? t("webworkspace.inbox.archivedLabel") : t("card.inbox.label")}>
      <header className="web-inbox-header">
        <div className="web-inbox-heading">
          <h1 tabIndex={-1}>{archived ? t("chatlist.archive.showArchived") : t("webworkspace.nav.chats")}</h1>
          {sourceFilter.id && <button type="button" className="web-unread-filter" data-testid="web-filter-device-clear"
            aria-label={t("chatlist.filterClear", { label: sourceFilter.name })}
            onClick={() => { sourceFilter.select(); searchRef.current?.focus(); }}><span dir="auto">{sourceFilter.name}</span><X size={14} aria-hidden="true" /></button>}
          {scope !== "all" && <button type="button" className="web-unread-filter" data-testid="web-clear-scope"
            aria-label={t("chatlist.filterClear", { label: t(`chatlist.filter.${scope}`) })}
            onClick={() => { setScope("all"); searchRef.current?.focus(); }}>{t(`chatlist.filter.${scope}`)}<X size={14} aria-hidden="true" /></button>}
          {unreadOnly && <button type="button" className="web-unread-filter" data-testid="web-chat-clear-unread"
            aria-label={t("webworkspace.inbox.clearUnreadFilter")} onClick={() => {
              setUnreadOnly(false);
              searchRef.current?.focus();
            }}>{t("webworkspace.inbox.unreadOnly")}<X size={14} aria-hidden="true" /></button>}
        </div>
        <div className="web-inbox-tools">
          <label className="web-search" data-testid="web-conversation-search-field"><Search size={16} aria-hidden="true" />
            <input ref={searchRef} type="search" aria-label={archived ? t("webworkspace.inbox.searchArchived") : t("chatlist.search.chats")} placeholder={archived ? t("webworkspace.inbox.searchArchived") : t("chatlist.search.chats")} data-testid="web-conversation-search" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <button className="web-inbox-tool" type="button" aria-label={t("webworkspace.inbox.unread")} title={t("webworkspace.inbox.unread")} data-testid="web-chat-filter-unread"
            aria-pressed={unreadOnly} onClick={() => setUnreadOnly(current => !current)}><Mail size={17} aria-hidden="true" /></button>
          <details className="web-inbox-more" onToggle={toggleMore} onKeyDown={navigateFilters}>
            <summary className="web-inbox-tool" data-testid="web-chat-more" aria-label={t("chatlist.filterOptions")}>
              <Ellipsis size={19} aria-hidden="true" />
            </summary>
            <div className="web-scope-options">
              {(["all", "human", "agent", "group"] as const).map(option =>
                <button key={option} className="web-button" type="button" data-testid={"web-filter-" + option}
                  aria-pressed={scope === option} onClick={event => {
                    setScope(option);
                    const menu = event.currentTarget.closest("details");
                    if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
                  }}>{t(`chatlist.filter.${option}`)}</button>)}
            <InboxSourceFilter filter={sourceFilter} prefix="web" close={() => {
              const menu = inboxRef.current?.querySelector<HTMLDetailsElement>(".web-inbox-more");
              if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
            }} />
            <button type="button" className="web-button" data-testid="web-chat-archive" onClick={event => {
              const menu = event.currentTarget.closest("details");
              if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
              setArchived(!archived); setScope("all"); setQuery(""); setUnreadOnly(false);
            }}><Archive size={16} aria-hidden="true" />
              {archived ? t("chatlist.archive.showAll") : t("chatlist.archive.showArchived")}
            </button>
            </div>
          </details>
        </div>
      </header>
      <div className="web-inbox-items">
        {!filterActive && <DeviceChats peers={devicePeers} open={peer => go({ view: "chats", person: peer.code })} />}
        {(loadingAgents || loadingRunners) && <p role="status">{t("webworkspace.loading.agents")}</p>}
        {(error || runnerError) && <div className="web-inline-status" role="alert">{[error, runnerError].filter(Boolean).join(" ")}
          <button type="button" className="web-button" data-testid="web-inbox-catalog-retry" {...retryProps}>{t("common.retry")}</button></div>}
        {organization.error && <p role="alert">{organization.error}</p>}
        {reading.error && <p role="alert">{reading.error}</p>}
        {shared.error && <p role="alert" data-testid="web-shared-conversations-error">{shared.error}</p>}
        {owned.error && <p role="alert">{owned.error}</p>}
        {pinned.length > 0 && <section aria-label={t("chatlist.pinned.group")} data-testid="web-chat-pinned-section">
          <ul className={filterActive ? undefined : "pin-grid"}>{pinned.map(({ kind, row }, index) => renderRow(kind, row, index))}</ul>
        </section>}
        {noMatches && (filterActive || !emptyInbox) && <InboxEmpty prefix="web" query={term} archived={archived}
          filter={scope} device={sourceFilter.id} unreadOnly={unreadOnly} hasMore={shared.hasMore || owned.hasMore}
          hasWiderMatch={() => listed.some(({ kind, rows }) => rows.some(row => matchesSearch(kind, row)))}
          onRecover={recoverInbox} />}
        {dialogs.length > 0 && <section data-testid="web-chat-dialogs">
          <ul>{dialogs.map(({ kind, row }) => renderRow(kind, row))}</ul>
        </section>}
        <ConversationMore className="web-button" testId="web-shared-conversations-more" hasMore={shared.hasMore}
          loading={shared.loading} fallback={searchRef} rowSelector='[data-testid="web-shared-conversation"]'
          onMore={shared.loadMore}>{t("webworkspace.more.shared")}</ConversationMore>
        <ConversationMore className="web-button" testId="web-owned-conversations-more" hasMore={owned.hasMore}
          loading={owned.loading} fallback={searchRef} rowSelector='[data-testid="web-workspace-conversation"]'
          onMore={owned.loadMore}>{owned.error ? t("webworkspace.more.workspaceRetry") : t("webworkspace.more.workspace")}</ConversationMore>
      </div>
    </aside>
    <div className="web-conversation-detail" ref={detailRef} tabIndex={-1} role="region" aria-label={t("webworkspace.detail.label")}>
      {(welcomeOrigin || route.community) && <section className="web-community-pane" hidden={!route.community}
        aria-label={officialWelcomeName()} data-testid="web-community">
        <header className="web-community-header">
          <button type="button" className="web-icon-button" onClick={back} aria-label={t("webchat.chat.back")} title={t("webchat.chat.back")} data-testid="web-community-back">
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
          <span className="web-identity"><Avatar group size="small" /></span>
          <div className="web-community-title"><strong>{officialWelcomeName()}</strong>
            {joined && <small data-testid="web-community-greeting">{t("webworkspace.welcome.community")}</small>}
          </div>
          <a className="web-button" href={routeHref(builtinAgents)} onClick={event => intercept(event, builtinAgents, go)}
            data-testid="web-community-agents">{t("webworkspace.agents.builtin")}</a>
        </header>
        {welcomeOrigin ? <iframe ref={welcomeFrame} title={officialWelcomeName()} src={welcomeOrigin + "/?welcome=1"}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" data-testid="web-community-frame"
          onLoad={event => event.currentTarget.contentWindow?.postMessage({ type: "pile-in-welcome-open" }, welcomeOrigin)} /> :
          <p role="status" className="web-view-loading">{t("webworkspace.community.unavailable")}</p>}
      </section>}
      {!route.community &&
      <ErrorBoundary key={routeHref(!hasSelection && emptyInbox ? guideRoute : route)} className="web-view-error" testId="web-view-error"
        message={t("webworkspace.error.conversation")}><Suspense fallback={null}>
      {feedback && route.feedback === "pip" ? <FeedbackAgent key={profile.code} actorCode={profile.code} close={back} /> :
        agent ? <WebAgentChat key={agent.hosted ? `hosted/${agent.id}` : agent.id} agent={agent} actorCode={profile.code} onClose={back} onRead={onRead}
        onOpenGuide={() => go(guideRoute)} onFeedback={feedback ? () => go(feedbackRoute) : undefined}
        onConversationReady={conversationReady} onSessionChanged={onSessionChanged} /> :
        workspaceSource && workspaceAgent ? <WebOwnedWorkspaceChat key={JSON.stringify([profile.code, route.workspace, route.thread])} actorCode={profile.code}
          onFeedback={feedback ? () => go(feedbackRoute) : undefined}
          sourceId={workspaceSource} agentId={workspaceAgent} initialThreadId={workspaceThread} returnToInbox={route.fromInbox}
          group={workspaceEntry?.accountKind === "group"} avatarMembers={workspaceEntry?.avatarMembers} roster={workspaceEntry?.groupMembers} sourceName={workspaceEntry?.sourceName} initialTitle={workspaceEntry?.title}
          indexedVersion={workspaceEntry?.historyVersion} appearance={workspaceEntry ? workspaceEntry.appearance ?? null : undefined}
          onClose={route.fromInbox ? back : () => go({ view: route.thread === undefined ? "agents" : "requests" })}
          excerptTargets={receivedAgentExcerpt ? shared : undefined}
          onConversationReady={conversationReady}
          onSessionChanged={onSessionChanged} /> :
        person ? <div className="web-peer-pane web-friend-chat"><Friends key={person.code} browser initialChat={{ actorCode: profile.code, person }}
          onConversationReady={conversationReady} webWorkspace={{ onCloseChat: back }} /></div> :
        route.group && groupOpen ? <section className="web-peer-pane web-group-chat" aria-label={t("webworkspace.detail.group")} data-testid="web-group-chat"><Friends key={route.group} browser
          onConversationReady={conversationReady} webWorkspace={{ groupId: route.group, onOpenGroup: openGroup, onCloseChat: back }} /></section> :
        route.runner && runnerOpen ? <section className="web-conversation-pane web-runner-chat" aria-label={t("webworkspace.detail.runner")} data-testid="web-runner-chat">
          <button type="button" className="web-button" aria-label={t("webchat.chat.back")} data-testid="web-chat-back" onClick={back}><ArrowLeft size={16} aria-hidden="true" />{t("webworkspace.nav.chats")}</button>
          <div className="friends-panel"><PairedRunnerPanel key={route.runner} accountScope={profile.code} conversationId={route.runner} jobId={route.job}
            onOpenConversation={runnerListed ? runner => go({ view: "chats", runner }) : undefined} onSessionChanged={onSessionChanged} /></div>
        </section> :
        officialSelection && (loadingAgents || Boolean(error)) ? <div className="web-empty" data-testid="web-conversation-unavailable">
          {!loadingAgents && <p role="alert">{error}</p>}
          {error && <button type="button" className="web-button" data-testid="web-detail-catalog-retry" {...retryProps}>{t("common.retry")}</button>}
          <button type="button" className="web-button" onClick={back}>{t("webchat.chat.back")}</button>
        </div> :
        route.guide || officialSelection ? guide :
        hasSelection ? <div className="web-empty" data-testid="web-conversation-unavailable">
          {!(route.agent && loadingAgents) && <p role="status">{route.agent && error ? error : t("webworkspace.detail.unavailable")}</p>}
          {route.agent && error && <button type="button" className="web-button" data-testid="web-detail-catalog-retry" {...retryProps}>{t("common.retry")}</button>}
          <button type="button" className="web-button" onClick={back}>{t("webchat.chat.back")}</button>
        </div> : emptyInbox ? guide : <div className="web-empty">
          <div className="web-empty-icon"><MessageCircle size={28} aria-hidden="true" /></div>
          <h2>{t("webworkspace.empty.start")}</h2>
          <p>{t("webworkspace.empty.startHint")}</p>
          <a className="web-button web-primary" href={routeHref({ view: "agents" })} onClick={event => intercept(event, { view: "agents" }, go)}>{t("webworkspace.empty.viewAgents")} <ArrowRight size={16} aria-hidden="true" /></a>
        </div>}
      </Suspense></ErrorBoundary>}
    </div>
  </main></ForwardProvider>;
}
