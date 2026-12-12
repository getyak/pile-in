import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Mail } from "lucide-react";
import mark from "@agentstudio/brand/assets/pile-in-favicon.png";
import apple from "@agentstudio/brand/assets/sign-in-apple.png";
import google from "@agentstudio/brand/assets/sign-in-google.png";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { authenticateFriends, friendsProviderLabels, type FriendsProvider, type ProviderProof } from "./friends-provider";
import { desktopBridge } from "./native";
import { friendAction, friendError } from "./friend-api";
import { FriendsFailure } from "./FriendsFailure";
import { useI18n } from "./use-i18n";

type Challenge = { challengeId: string; retryAt?: string; expiresAt?: string; email?: string };

/**
 * The code notice marks up the address and the expiry, so the sentence is split
 * on its placeholders and the two values are put back inside the tags.
 */
function codeNotice(address: string, expiry: string | null, expiresAt?: string) {
  const template = t(expiry === null ? "friendsign.notice.codeSentWithoutExpiry" : "friendsign.notice.codeSent");
  return template.split(/(\{email\}|\{expiry\})/).map((part, index) => {
    if (part === "{email}") return <strong key={index}>{address}</strong>;
    if (part === "{expiry}") return <time key={index} dateTime={expiresAt}>{expiry}</time>;
    return part;
  });
}

export function focusFriendsInput(input: HTMLInputElement | null) {
  if (!input) return;
  // Defer until the surrounding dialog has opened and chosen its default focus.
  queueMicrotask(() => { if (input.isConnected) input.focus({ preventScroll: true }); });
}

export function FriendsSignIn<T>({ available, providers, origin, focusOnMount, onSignedIn }: {
  available: boolean;
  providers?: FriendsProvider[];
  origin?: string;
  focusOnMount?: boolean;
  onSignedIn: (state: T) => void;
}) {
  useI18n();
  const desktop = desktopBridge();
  const browserProviders = !desktop && (!origin || origin === location.origin) && !navigator.userAgent.includes("AgentRoomCardWindow/1");
  const methods = desktop?.openFriendsSignIn || browserProviders
    ? (["apple", "google"] as const).filter(provider => providers?.includes(provider)) : [];
  const [showEmail, setShowEmail] = useState(false);
  const [waiting, setWaiting] = useState<FriendsProvider>();
  const [linkProof, setLinkProof] = useState<ProviderProof>();
  const [providerAddress, setProviderAddress] = useState(false);
  const flow = useRef<AbortController>(null);
  useEffect(() => () => flow.current?.abort(), []);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [challenge, setChallenge] = useState<Challenge>();
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [emailNotice, setEmailNotice] = useState<MessageId>();
  const methodButtons = useRef<Partial<Record<FriendsProvider, HTMLButtonElement>>>({});

  useEffect(() => {
    if (retryAt <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= retryAt) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  const retrySeconds = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const expiresAt = Date.parse(challenge?.expiresAt ?? "");
  const expiryLabel = dateTimeFormat(activeLocale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    try { await work(); }
    catch (error) { setFailure(error); }
    finally { setBusy(false); }
  };
  const send = () => run(async () => {
    const response = await friendAction<Challenge>("auth-start", providerAddress && linkProof
      ? { providerReceipt: linkProof.receipt, providerVerifier: linkProof.verifier } : { email: email.trim() });
    const current = Date.now();
    const retryTime = Date.parse(response.retryAt ?? "");
    setNow(current);
    setRetryAt(Number.isFinite(retryTime) ? Math.min(retryTime, current + 60_000) : 0);
    setCode("");
    setChallenge(response);
  });
  // Older Friends servers require useExisting to sign in from a device with an unlinked card.
  const verify = () => run(async () => {
    if (!challenge || !/^[0-9]{6}$/.test(code)) return;
    onSignedIn(await friendAction<T>("auth-verify", { challengeId: challenge.challengeId, code, ...(name.trim() && { name: name.trim() }), useExisting: true,
      ...(linkProof && { providerReceipt: linkProof.receipt, providerVerifier: linkProof.verifier }) }));
  });

  const finishProvider = async (value: ProviderProof) => {
    onSignedIn(await friendAction<T>("auth-provider-finish", { ...value, ...(name.trim() && { name: name.trim() }), useExisting: true }));
  };
  const startProvider = (provider: FriendsProvider) => run(async () => {
    const controller = new AbortController();
    flow.current = controller;
    setLinkProof(undefined);
    setProviderAddress(false);
    setEmailNotice(undefined);
    setWaiting(provider);
    let cancelled = false;
    try {
      const result = await authenticateFriends(provider, controller.signal);
      setWaiting(undefined);
      if (result === "email-required" || result?.needsEmail) {
        if (typeof result === "object") {
          setLinkProof({ receipt: result.receipt, verifier: result.verifier });
          setProviderAddress(result.providerEmailCode);
        }
        setShowEmail(true);
        if (!available) setFailure(new Error(t("friendsign.error.emailRequiredUnavailable")));
        else setEmailNotice(typeof result === "object" ? "friendsign.notice.emailVerify" : "friendsign.notice.emailCode");
      } else if (result) {
        const { receipt, verifier } = result;
        await finishProvider({ receipt, verifier });
      } else {
        cancelled = true;
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      cancelled = true;
    } finally {
      flow.current = null;
      setWaiting(undefined);
      if (cancelled) window.requestAnimationFrame(() => methodButtons.current[provider]?.focus());
    }
  });

  const emailVisible = Boolean(challenge) || available && (showEmail || !methods.length);
  const clearProvider = () => {
    setLinkProof(undefined);
    setProviderAddress(false);
    setEmailNotice(undefined);
  };
  const chooseMethod = () => {
    setShowEmail(false);
    clearProvider();
    setChallenge(undefined);
    setCode("");
    setRetryAt(0);
    setFailure(undefined);
    window.requestAnimationFrame(() => methods[0] && methodButtons.current[methods[0]]?.focus());
  };
  const changeEmail = () => {
    if (linkProof) {
      clearProvider();
      setEmail("");
    }
    setChallenge(undefined);
    setRetryAt(0);
    setCode("");
    setFailure(undefined);
    setShowEmail(true);
  };
  const title = challenge ? t("friendsign.title.code") : emailVisible && linkProof ? t("friendsign.title.verifyEmail")
    : emailVisible && showEmail ? t("friendsign.title.emailLogin") : t("profile.home.signIn");
  return <form className="friends-card friends-sign-in" data-testid="friends-account-login" onSubmit={event => {
    event.preventDefault();
    if (emailVisible) void (challenge ? verify() : send());
  }}>
    <header className="friends-sign-in-header">
      <img src={mark} alt="" width="52" height="52" />
      <div>
        <h3>{title}</h3>
        {challenge ?
          <p role="status">{codeNotice(challenge.email ?? email, Number.isFinite(expiresAt) ? expiryLabel.format(expiresAt) : null, challenge.expiresAt)}</p> :
          <p>{emailVisible ? providerAddress ? t("friendsign.notice.emailToProvider")
            : emailNotice ? t(emailNotice) : t("friendsign.notice.emailDefault") : t("friendsign.notice.emailAccount")}</p>}
      </div>
    </header>
    {failure != null && <FriendsFailure message={friendError(failure)} error={failure} step={t("friendsign.step.signIn")}
      origin={origin || (!desktop ? location.origin : undefined)} testId="friends-account-error" />}
    {!emailVisible && methods.length > 0 && <>
      <div className="friends-sign-in-methods">
        {methods.map(provider => <button key={provider} type="button" className={`friends-provider-button ${provider}`}
          ref={button => { methodButtons.current[provider] = button ?? undefined; }}
          onClick={() => void startProvider(provider)} disabled={busy}
          data-testid={`friends-account-${provider}`}>
          <img src={provider === "apple" ? apple : google} alt="" />
          {t(friendsProviderLabels[provider])}
        </button>)}
        {waiting && <div className="friends-row friends-sign-in-wait">
          <small role="status">{t("friendsign.hint.browserSignIn")}</small>
          <button type="button" className="friends-text" onClick={() => flow.current?.abort()} data-testid="friends-account-cancel">{t("common.cancel")}</button>
        </div>}
      </div>
      {available && <button type="button" className="friends-text friends-sign-in-alternative" onClick={() => {
        setShowEmail(true);
        setFailure(undefined);
      }} disabled={busy} data-testid="friends-account-email-option"><Mail size={17} />{t("friendsign.action.useEmailCode")}</button>}
      {methods.includes("apple") && <p className="friends-sign-in-hint">{t("friendsign.hint.appleAccount")}</p>}
    </>}
    {!available && !methods.length && !challenge && <p className="friends-muted" role="status">{t("friendsign.notice.noMethods")}</p>}
    {challenge ? <>
      <label className="friends-field">{t("friendsign.field.code")}<input key="code" ref={focusFriendsInput} required inputMode="numeric" autoComplete="one-time-code"
        pattern="[0-9]{6}" maxLength={6} value={code} readOnly={busy}
        onChange={event => setCode(event.target.value.replace(/\D/g, ""))} data-testid="friends-account-code" /></label>
      <label className="friends-field">{t("friendsign.field.nickname")}<input value={name} maxLength={64} autoComplete="nickname" placeholder={t("friendsign.field.nicknamePlaceholder")} readOnly={busy}
        onChange={event => setName(event.target.value)} data-testid="friends-account-name" /></label>
      <button type="submit" className="friends-button primary friends-sign-in-submit" disabled={busy || code.length !== 6}
        data-testid="friends-account-verify">{busy ? t("friendsign.action.verifying") : t("connections.local.login")}</button>
      <div className="friends-actions friends-sign-in-actions">
        <button type="button" className="friends-text" disabled={busy || !available || retrySeconds > 0} onClick={() => void send()} data-testid="friends-account-resend">
          {retrySeconds > 0 ? t("friendsign.action.resendIn", { count: retrySeconds }) : t("friendsign.action.resendCode")}
        </button>
        <button type="button" className="friends-text" disabled={busy} onClick={changeEmail} data-testid="friends-account-change-email">{t("friendsign.action.changeEmail")}</button>
        {linkProof && methods.length > 0 && <button type="button" className="friends-text" disabled={busy}
          onClick={chooseMethod} data-testid="friends-account-methods">{t("friendsign.action.otherMethods")}</button>}
      </div>
    </> : emailVisible && <>
      {!providerAddress && <label className="friends-field">{t("friendsign.field.email")}<input key="email" ref={focusOnMount || showEmail ? focusFriendsInput : undefined} type="email" required maxLength={254}
        autoComplete="email" value={email} readOnly={busy} onChange={event => setEmail(event.target.value)} data-testid="friends-account-email" /></label>}
      <button type="submit" className="friends-button primary friends-sign-in-submit" disabled={busy || !providerAddress && !email.trim()} data-testid="friends-account-start">
        {busy ? t("matrixagentcard.action.sending") : t("friendsign.action.sendCode")}
      </button>
      {(methods.length > 0 || linkProof) && <div className="friends-actions friends-sign-in-actions">
        {methods.length > 0 && <button type="button" className="friends-text friends-sign-in-back" disabled={busy}
          onClick={chooseMethod} data-testid="friends-account-methods"><ArrowLeft size={16} />{t("friendsign.action.otherMethods")}</button>}
        {providerAddress && <button type="button" className="friends-text" disabled={busy} onClick={() => {
          setProviderAddress(false);
          setFailure(undefined);
        }} data-testid="friends-account-enter-email">{t("friendsign.action.enterEmail")}</button>}
        {!providerAddress && linkProof && <button type="button" className="friends-text" disabled={busy} onClick={() => {
          clearProvider();
          setFailure(undefined);
        }}>{t("friendsign.action.continueWithEmail")}</button>}
      </div>}
    </>}
  </form>;
}
