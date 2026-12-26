import { lazy, Suspense, useCallback } from "react";
import type { FriendsState } from "./Friends";
import { useFriendsAccount } from "./FriendsAccount";
import { FriendsSignIn } from "./FriendsSignIn";
import { FriendsFailure } from "./FriendsFailure";
import { friendsUnconfigured } from "./friends-diagnostics";
import { Brand } from "./WebBrand";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";

const WebSignedWorkspace = lazy(() => import("./WebSignedWorkspace").then(module => ({ default: module.WebSignedWorkspace })));

function WebOpening({ message }: { message: string }) {
  return <main className="web-entry">
    <div className="web-opening" data-testid="web-opening" role="status">
      <Brand />
      <span>{message}</span>
    </div>
  </main>;
}

export function WebWorkspace() {
  useI18n();
  const { state, error, failure, browserAuthEpoch, browserAuthPending, setState, refresh } = useFriendsAccount();
  // The failure panel reports progress until this read settles, so it is
  // returned rather than started and forgotten.
  const refreshAccount = useCallback(async () => { await refresh({ fresh: true }); }, [refresh]);
  const sessionChanged = useCallback(() => {
    setState(null);
    void refreshAccount();
  }, [refreshAccount, setState]);
  const profile = state?.auth?.signedIn === true ? state.profile : null;
  if (profile && state) return <Suspense fallback={<WebOpening message={t("chatmedia.workspace.status.opening")} />}>
    <WebSignedWorkspace key={JSON.stringify([state.origin, profile.code, browserAuthEpoch])}
      state={state} profile={profile} onSessionChanged={sessionChanged} />
  </Suspense>;

  if (!state && !error) {
    return <WebOpening message={browserAuthPending ? t("chatmedia.workspace.account.checking") : t("chatmedia.workspace.account.connecting")} />;
  }
  const disabled = state?.enabled === false;
  const failureMessage = error || (disabled ? friendsUnconfigured().message : "");
  return <main className="web-entry" data-testid="web-sign-in">
    <div className="web-entry-grid">
      <section className="web-entry-intro">
        <Brand />
        <div className="web-entry-copy">
          <h1>{t("chatmedia.workspace.headline")}</h1>
          <p>{t("chatmedia.workspace.intro")}</p>
        </div>
      </section>
      <section className="friends-panel web-entry-account" aria-label={t("profile.home.accountTitle")}>
        {failureMessage && <FriendsFailure message={failureMessage} error={failure ?? friendsUnconfigured()}
          step={t("friends.step.readAccount")} origin={location.origin} retry={refreshAccount} testId={error ? "friends-error" : "friends-unconfigured"} />}
        {state?.enabled && <>
          {state.sessionExpired && <p role="status" data-testid="web-session-expired">{t("chatmedia.workspace.account.expired")}</p>}
          <FriendsSignIn<FriendsState> available={state.enabled && state.auth?.available === true} providers={state.auth?.providers} onSignedIn={setState} />
        </>}
      </section>
    </div>
  </main>;
}
