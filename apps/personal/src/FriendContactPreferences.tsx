import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Star, X } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { RequestError } from "./api";
import { friendAction, friendError } from "./friend-api";
import type { FriendsState } from "./Friends";
import { useFriendsAccount } from "./FriendsAccount";
import { contactPreferenceRequest, hasSyncedContactLabels, type FriendContactPreference } from "./friends-account-state";
import { contactLabelNameKey, friendLabelTarget, useContactLabels } from "./ContactLabels";
import { desktopBridge } from "./native";
import { useI18n } from "./use-i18n";
import "./friends.css";

export function SyncedFriendContactPreferences({ actorCode, code }: { actorCode: string; code: string }) {
  const { state, getSnapshot, setState, refresh } = useFriendsAccount();
  const localLabels = useContactLabels();
  if (state?.profile?.code !== actorCode || !state.auth?.signedIn || !state.contactPreferences) return null;
  const { origin } = state;
  const preference = state.contactPreferences.find(item => item.code === code);
  const labelsSet = hasSyncedContactLabels(preference, state.contactLabelsSet?.includes(code));
  const target = friendLabelTarget(origin, actorCode, code);
  const assigned = target && localLabels?.snapshot.assignments[target];
  const legacyLabels = localLabels?.snapshot.labels.filter(label => assigned && assigned.includes(label.id)).map(label => label.name) ?? [];
  const isCurrent = (snapshot: FriendsState | null) =>
    snapshot?.auth?.signedIn === true && snapshot.profile?.code === actorCode && snapshot.origin === origin;

  async function save(value: FriendContactPreference, labelsEdited: boolean) {
    const { state: signedIn } = getSnapshot();
    if (!signedIn || !isCurrent(signedIn)) throw new Error(t("contactprefs.prefs.loginChanged"));
    try {
      const { contactPreference, labelsSet } = await friendAction<{ contactPreference: FriendContactPreference; labelsSet?: boolean }>(
        "contact-preferences-set", {
          ...contactPreferenceRequest(value, labelsEdited, signedIn), actorCode,
          ...(desktopBridge() && { expectedProfileCode: actorCode }),
        });
      setState(current => {
        if (!current || !isCurrent(current)) return current;
        const preferences = current.contactPreferences ?? [];
        const existing = preferences.find(item => item.code === code);
        if (existing && existing.version > contactPreference.version) return current;
        const nextLabelsSet = labelsSet ?? contactPreference.labelsSet;
        const saved = labelsSet === undefined ? contactPreference : { ...contactPreference, labelsSet };
        const explicit = current.contactLabelsSet?.filter(peer => peer !== code);
        return { ...current, contactPreferences: [...preferences.filter(item => item.code !== code), saved],
          ...(explicit && nextLabelsSet !== undefined && { contactLabelsSet: nextLabelsSet ? [...explicit, code] : explicit }) };
      });
    } finally {
      if (isCurrent(getSnapshot().state)) void refresh({ fresh: true });
    }
  }
  return <FriendContactPreferences key={JSON.stringify([origin, actorCode, code])} code={code} value={preference}
    labelsSet={labelsSet} legacyLabels={legacyLabels} onSave={save} />;
}

function FriendContactPreferences({ code, value, labelsSet, legacyLabels, onSave }: {
  code: string;
  value?: FriendContactPreference;
  labelsSet: boolean;
  legacyLabels: string[];
  onSave: (value: FriendContactPreference, labelsEdited: boolean) => Promise<void>;
}) {
  const [draft, setDraft] = useState<FriendContactPreference>();
  const [labelsEdited, setLabelsEdited] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const editButton = useRef<HTMLButtonElement>(null);
  const labelInput = useRef<HTMLInputElement>(null);
  const restoreEdit = useRef(false);
  const labelHint = useId();
  useI18n();
  const labelName = newLabel.normalize("NFKC").trim();
  const labelError = !draft || !labelName ? ""
    : [...labelName].length > 24 ? t("contactprefs.matrix.tooLong", { limit: 24 })
    : draft.labels.some(label => contactLabelNameKey(label) === contactLabelNameKey(labelName))
      ? t("contactprefs.matrix.duplicateLabel")
      : draft.labels.length >= 12 ? t("contactprefs.matrix.tooManyLabels") : "";

  useLayoutEffect(() => {
    if (!draft && restoreEdit.current) {
      restoreEdit.current = false;
      editButton.current?.focus();
    }
  }, [draft]);

  function edit() {
    const initial = value ?? { code, version: 0, alias: "", note: "", labels: [], favorite: false, hidden: false };
    setDraft(labelsSet ? initial : { ...initial, labels: legacyLabels.slice(0, 12) });
    setLabelsEdited(false);
    setNewLabel("");
    setError("");
  }

  function addLabel() {
    if (!draft || !labelName || labelError) return;
    setDraft({ ...draft, labels: [...draft.labels, labelName] });
    setLabelsEdited(true);
    setNewLabel("");
    labelInput.current?.focus();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || saving || labelName) return;
    const form = event.currentTarget;
    setSaving(true);
    setError("");
    try {
      await onSave(draft, labelsEdited);
      restoreEdit.current = document.activeElement === document.body || form.contains(document.activeElement);
      setDraft(undefined);
    } catch (error) {
      setError(error instanceof RequestError && error.code === "friend_state_changed"
        ? t("contactprefs.prefs.updatedElsewhere")
        : friendError(error));
    } finally {
      setSaving(false);
    }
  }

  return <section className="friends-card friends-contact-preferences" data-testid="friend-contact-preferences" aria-label={t("contactprefs.prefs.title")}>
    <div className="friends-row">
      <h3>{t("contactprefs.prefs.title")}</h3>
      {!draft && <button ref={editButton} type="button" className="friends-text" onClick={edit} data-testid="friend-contact-preferences-edit">{t("agentprofile.soul.edit")}</button>}
    </div>
    {draft ? <form onSubmit={save}>
      <fieldset disabled={saving}>
        <label className="friends-field">{t("contactprefs.prefs.alias")}<input autoFocus value={draft.alias} maxLength={64}
          onChange={event => setDraft({ ...draft, alias: event.target.value })} data-testid="friend-contact-alias" /></label>
        <label className="friends-field">{t("contactprefs.prefs.note")}<textarea value={draft.note} maxLength={500}
          onChange={event => setDraft({ ...draft, note: event.target.value })} data-testid="friend-contact-note" /></label>
        {!!draft.labels.length && <div className="friends-actions friends-contact-tags" role="group" aria-label={t("requests.filter.label")}>
          {draft.labels.map(label => <button type="button" className="friends-text" key={label}
            onClick={() => {
              setDraft({ ...draft, labels: draft.labels.filter(value => value !== label) });
              setLabelsEdited(true);
              labelInput.current?.focus();
            }}
            data-testid={`friend-contact-label-remove-${contactLabelNameKey(label)}`}
            aria-label={t("contactprefs.prefs.removeLabel", { label })}>{label}<X size={13} aria-hidden="true" /></button>)}
        </div>}
        <div className="friends-row friends-contact-tag-editor">
          <label className="friends-field">{t("contactprefs.prefs.newLabel")}<input ref={labelInput} value={newLabel} maxLength={48}
            aria-invalid={!!labelError} aria-describedby={labelError ? labelHint : undefined}
            onChange={event => setNewLabel(event.target.value)} onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") { event.preventDefault(); addLabel(); }
              if (event.key === "Escape" && newLabel) {
                event.preventDefault(); event.stopPropagation(); setNewLabel("");
              }
            }} data-testid="friend-contact-label" /></label>
          <button type="button" className="friends-button" onClick={addLabel}
            disabled={!labelName || !!labelError}
            data-testid="friend-contact-label-add"><Plus size={16} aria-hidden="true" />{t("contactprefs.prefs.addLabel")}</button>
        </div>
        {labelError && <small className="friends-error" role="status" id={labelHint} data-testid="friend-contact-label-error">{labelError}</small>}
        <div className="friends-contact-toggles">
          <label><input type="checkbox" checked={draft.favorite}
            onChange={event => setDraft({ ...draft, favorite: event.target.checked })} data-testid="friend-contact-favorite" />{t("library.action.favorite")}</label>
          <label><input type="checkbox" checked={draft.hidden}
            onChange={event => setDraft({ ...draft, hidden: event.target.checked })} data-testid="friend-contact-hide" />{t("contactprefs.prefs.hide")}</label>
        </div>
      </fieldset>
      {error && <p role="alert" className="friends-error">{error}</p>}
      <div className="friends-actions">
        <button type="button" className="friends-text" disabled={saving} data-testid="friend-contact-preferences-cancel"
          onClick={() => { restoreEdit.current = true; setDraft(undefined); }}>{t("common.cancel")}</button>
        <button type="submit" className="friends-button primary" disabled={saving || !!labelName}
          data-testid="friend-contact-preferences-save">{saving ? t("contacts.saving") : t("common.save")}</button>
      </div>
    </form> : value && <div data-testid="friend-contact-preferences-summary">
      {value.alias && <p>{value.alias}</p>}
      {value.note && <p className="friends-contact-note">{value.note}</p>}
      <div className="friends-actions">
        {value.favorite && <small><Star size={13} aria-hidden="true" />{t("library.action.favorited")}</small>}
        {value.hidden && <small>{t("contactprefs.prefs.hidden")}</small>}
        {value.labels.map(label => <small key={label}>{label}</small>)}
      </div>
    </div>}
  </section>;
}
