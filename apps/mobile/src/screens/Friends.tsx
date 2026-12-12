import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { matchingFriends } from "../lib/logic";
import { Avatar, Button, ErrorText } from "../components/ui";
import { FriendsMobileClient, type FriendsProvider, type MobileFriendsState, type ProviderProof } from "../lib/friends";
import { makeStyles, useColors } from "../lib/theme";

const appMark = require("@agentstudio/brand/assets/pile-in-favicon.png");
const providerMarks = {
  apple: require("@agentstudio/brand/assets/sign-in-apple.png"),
  google: require("@agentstudio/brand/assets/sign-in-google.png"),
};
const providerLabels = { apple: "通过 Apple 继续", google: "通过 Google 继续" };

export function FriendsScreen({ openMatrix, matrixLabel }: { openMatrix: () => void; matrixLabel: string }) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [client] = useState(() => new FriendsMobileClient());
  const [state, setState] = useState<MobileFriendsState>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const pending = useRef(false);
  const initialized = useRef(false);
  const [providerProof, setProviderProof] = useState<ProviderProof>();
  const [showEmail, setShowEmail] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");

  async function run(work: () => Promise<void>, refresh = false) {
    if (pending.current) return;
    pending.current = true;
    if (refresh) setRefreshing(true);
    else setBusy(true);
    setError(null);
    try { await work(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "暂时无法完成，请重试。"); }
    finally {
      pending.current = false;
      setBusy(false);
      setRefreshing(false);
    }
  }

  async function refresh() {
    const next = await (initialized.current ? client.refresh() : client.restore());
    initialized.current = true;
    setState(next);
  }

  useEffect(() => {
    void run(refresh, true);
    const subscription = AppState.addEventListener("change", value => {
      if (value === "active") void run(refresh, true);
    });
    return () => subscription.remove();
  }, [client]);

  const send = () => run(async () => {
    const result = await client.startEmail(email.trim());
    setChallenge(result.challengeId);
    setCode("");
  });
  const verify = () => run(async () => {
    setState(await client.verifyEmail(challenge, code, providerProof));
    setProviderProof(undefined);
    setChallenge("");
    setCode("");
  });
  const providerSignIn = (provider: FriendsProvider) => run(async () => {
    setProviderProof(undefined);
    const result = await client.signIn(provider);
    if (result === "email-required" || result && "providerReceipt" in result) {
      if (typeof result === "object") setProviderProof(result);
      setShowEmail(true);
      setError(!state?.auth?.available ? "此地址需要邮箱验证。当前服务暂未开启验证码登录。"
        : typeof result === "object" ? "请用验证码确认所选邮箱，下次即可直接登录。" : "请使用邮箱验证码登录。");
    } else if (result) {
      setState(result);
      setChallenge("");
      setCode("");
    }
  });

  const signedIn = state?.auth?.signedIn && state.profile;
  const allowed = state?.auth?.providers ?? [];
  // The iOS account screen offers an equivalent Apple option whenever it offers Google.
  const providers: FriendsProvider[] = Platform.OS === "ios" && !allowed.includes("apple")
    ? []
    : (["apple", "google"] as const).filter(provider => allowed.includes(provider));
  const showMethods = !challenge && !!providers.length;
  const showEmailForm = !!state?.auth?.available && (showEmail || !showMethods);
  return <KeyboardAvoidingView style={s.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[s.scroll, { paddingTop: insets.top + (signedIn ? 16 : 34), paddingBottom: insets.bottom + 28 }]}
      refreshControl={signedIn ? <RefreshControl refreshing={refreshing} onRefresh={() => void run(refresh, true)} /> : undefined}>
      <View style={s.content}>
        <View style={s.header}>
          {!signedIn && <Image source={appMark} style={s.mark} accessible={false} />}
          <Text accessibilityRole="header" style={s.title}>{signedIn ? "联系人" : "登录 Pile In"}</Text>
          {!signedIn && <Text style={s.subtitle}>使用同一邮箱，在不同设备上找回好友与名片。</Text>}
        </View>
        {signedIn ? <>
          <View style={s.identity} testID="friends-mobile-account">
            <Avatar name={signedIn.name} />
            <View style={s.contactInfo}>
              <Text style={s.identityName}>{signedIn.name}</Text>
              <Text style={s.code} selectable accessibilityLabel={`我的好友码 ${signedIn.code}`}>{signedIn.code}</Text>
            </View>
          </View>
          <ErrorText text={error} testID="friends-mobile-error" />
          <Directory key={signedIn.code} relationships={state.relationships} />
          <Button title="退出此设备的登录" variant="danger" testID="friends-mobile-logout" disabled={busy || refreshing}
            onPress={() => void run(async () => {
              setState(await client.logout());
              setEmail("");
              setCode("");
              setChallenge("");
              setShowEmail(false);
            })} />
        </> : !state && refreshing ? <ActivityIndicator color={c.accent} /> : !state ?
          <Button title="重试" testID="friends-mobile-retry" disabled={busy || refreshing} onPress={() => void run(refresh, true)} /> :
          <View style={s.form} testID="friends-mobile-login">
            {showMethods && <>
              {providers.map(provider => <Pressable key={provider} accessibilityRole="button"
                accessibilityState={{ disabled: busy || refreshing }}
                style={({ pressed }) => [s.provider, pressed && s.pressed, (busy || refreshing) && s.dimmed]}
                disabled={busy || refreshing} testID={`friends-mobile-${provider}`} onPress={() => void providerSignIn(provider)}>
                <Image accessible={false} source={providerMarks[provider]} style={provider === "apple" ? s.appleLogo : s.googleLogo} />
                <Text style={provider === "apple" ? s.appleTitle : s.googleTitle}>{providerLabels[provider]}</Text>
              </Pressable>)}
              {providers.includes("apple") && <Text style={s.hint}>已有账号？用 Apple 登录时，请共享原账号的邮箱。</Text>}
              {state.auth?.available && !showEmail && <Button title="使用邮箱验证码" variant="link"
                disabled={busy || refreshing} testID="friends-mobile-email-option" onPress={() => setShowEmail(true)} />}
            </>}
            {providerProof && state.auth?.available && <Button title="继续用邮箱登录" variant="link"
              disabled={busy || refreshing} onPress={() => { setProviderProof(undefined); setError(null); }} />}
            {showEmailForm && (challenge ? <>
              <Text style={s.hint}>验证码已发到 {email}，10 分钟内有效。</Text>
              <TextInput testID="friends-mobile-code" accessibilityLabel="邮箱验证码" placeholder="6 位验证码" placeholderTextColor={c.muted}
                autoComplete="one-time-code" textContentType="oneTimeCode" inputMode="numeric" maxLength={6} style={s.input}
                value={code} onChangeText={value => setCode(value.replace(/\D/g, ""))} editable={!busy} autoFocus returnKeyType="go"
                onSubmitEditing={() => { if (code.length === 6) void verify(); }} />
              <Button title="登录" tone="door" testID="friends-mobile-verify" busy={busy} disabled={refreshing || code.length !== 6} onPress={() => void verify()} />
              <Button title="重发验证码" variant="link" disabled={busy || refreshing} onPress={() => void send()} />
              <Button title="更换邮箱" variant="link" disabled={busy || refreshing} onPress={() => { setChallenge(""); setCode(""); setError(null); }} />
            </> : <>
              <TextInput testID="friends-mobile-email" accessibilityLabel="邮箱" autoCapitalize="none" autoCorrect={false}
                placeholder="邮箱地址" placeholderTextColor={c.muted} style={s.input} autoComplete="email" inputMode="email" maxLength={254}
                returnKeyType="send" value={email} onChangeText={setEmail} editable={!busy} onSubmitEditing={() => { if (email.trim()) void send(); }} />
              <Button title="获取验证码" tone="door" testID="friends-mobile-send" busy={busy} disabled={refreshing || !email.trim()} onPress={() => void send()} />
            </>)}
            {!state.auth?.available && !providers.length && <Text style={s.empty}>当前好友服务暂未开放登录。</Text>}
          </View>}
        {!signedIn && <ErrorText text={error} testID="friends-mobile-error" />}
        <Button title={matrixLabel} variant="link" testID="friends-mobile-matrix" onPress={openMatrix} disabled={busy} />
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function Directory({ relationships }: Pick<MobileFriendsState, "relationships">) {
  const s = useStyles();
  const c = useColors();
  const [search, setSearch] = useState("");
  const matches = matchingFriends(relationships, search);
  const hasFriends = relationships.some(item => item.state === "accepted");
  return <View style={s.directory}>
    {hasFriends && <View style={s.search}>
      <Ionicons name="search" size={20} color={c.muted} />
      <TextInput
        testID="friends-mobile-search" accessibilityLabel="搜索昵称或好友码"
        placeholder="搜索昵称或好友码" placeholderTextColor={c.muted}
        style={s.searchInput} value={search} onChangeText={setSearch}
        autoCorrect={false} autoCapitalize="none" returnKeyType="search"
      />
      {!!search && <Pressable testID="friends-mobile-clear-search" accessibilityRole="button" accessibilityLabel="清空搜索"
        onPress={() => setSearch("")} style={({ pressed }) => [s.clear, pressed && s.dimmed]}>
        <Ionicons name="close-circle" size={20} color={c.muted} />
      </Pressable>}
    </View>}
    <Text style={s.section} accessibilityRole="header" accessibilityLiveRegion="polite">
      {search.trim() && hasFriends ? "搜索结果" : "我的好友"} · {matches.length}
    </Text>
    <View style={s.list} testID="friends-mobile-contacts">
      {matches.length ? matches.map(({ person }, index) =>
        <View key={person.code} style={s.contact} testID={`friends-mobile-contact-${person.code}`}>
          <Avatar name={person.name} size={38} />
          <View style={[s.contactInfo, s.contactBody, index > 0 && s.divider]}>
            <Text style={s.contactName}>{person.name}</Text>
            <Text selectable style={s.code}>{person.code}</Text>
          </View>
        </View>
      ) : <Text style={s.empty}>{hasFriends ? "没找到匹配的好友，试试昵称或好友码。" : "还没有好友。添加好友后，下拉即可刷新列表。"}</Text>}
    </View>
  </View>;
}

const useStyles = makeStyles(c => ({
  root: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 24 },
  content: { width: "100%", maxWidth: 440, alignSelf: "center", gap: 18 },
  header: { alignItems: "flex-start", gap: 9, marginBottom: 6 },
  mark: { width: 48, height: 48, borderRadius: 12, marginBottom: 7 },
  title: { color: c.text, fontSize: 32, fontWeight: "700", letterSpacing: -0.7 },
  subtitle: { color: c.muted, fontSize: 15, lineHeight: 23, maxWidth: 320 },
  form: { gap: 10, borderRadius: 20, borderWidth: 1, borderColor: c.border, backgroundColor: c.glass, padding: 16 },
  provider: { minHeight: 46, overflow: "hidden", paddingVertical: 6, paddingHorizontal: 42, justifyContent: "center", alignItems: "center",
    backgroundColor: "#FFFFFF", borderColor: "#747775", borderWidth: 1, borderRadius: 9 },
  appleLogo: { position: "absolute", left: 0, width: 44, height: 44, resizeMode: "contain", borderRadius: 9 },
  googleLogo: { position: "absolute", left: 16, width: 18, height: 18, resizeMode: "contain" },
  appleTitle: { textAlign: "center", fontSize: 19, color: "#121212", fontWeight: "500" },
  googleTitle: { textAlign: "center", fontSize: 15, color: "#1F1F1F", fontWeight: "600" },
  pressed: { backgroundColor: "#F3F4F4" },
  dimmed: { opacity: 0.65 },
  hint: { color: c.muted, fontSize: 13, lineHeight: 20 },
  input: { color: c.text, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 10,
    minHeight: 46, paddingVertical: 10, paddingHorizontal: 12, fontSize: 16 },
  identity: { flexDirection: "row", alignItems: "center", padding: 14, gap: 12, backgroundColor: c.glass, borderColor: c.border, borderWidth: 1, borderRadius: 15 },
  identityName: { fontSize: 18, fontWeight: "700", color: c.text },
  directory: { gap: 10 },
  search: { flexDirection: "row", alignItems: "center", paddingLeft: 12, gap: 8, backgroundColor: c.surface, borderRadius: 14 },
  searchInput: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 9, paddingRight: 8, color: c.text, fontSize: 16 },
  clear: { width: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  section: { marginTop: 6, marginLeft: 3, color: c.muted, fontSize: 14, fontWeight: "600" },
  list: { paddingHorizontal: 12, borderRadius: 15, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface },
  contact: { flexDirection: "row", alignItems: "center", gap: 11 },
  contactBody: { paddingVertical: 12 },
  divider: { borderTopWidth: 1, borderTopColor: c.border },
  contactInfo: { flex: 1, minWidth: 0, gap: 3 },
  contactName: { color: c.text, fontSize: 16, fontWeight: "600" },
  code: { color: c.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  empty: { color: c.muted, paddingVertical: 13, lineHeight: 22 },
}));
