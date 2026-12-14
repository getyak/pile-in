import { useState } from "react";
import type { PersonalNotificationCommand, PersonalNotificationPreferences } from "./desktop-contract";
import { useI18n } from "./use-i18n";

export const conversationNotificationModes = [
  ["default", "preferences.modeDefault"], ["attention", "preferences.modeAttention"], ["mute", "preferences.modeMute"],
] as const;

export function NotificationSettings({ preferences, change }: {
  preferences: PersonalNotificationPreferences;
  change(command: PersonalNotificationCommand): Promise<void>;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const run = async (command: PersonalNotificationCommand) => {
    setBusy(true);
    setNotice("");
    try {
      await change(command);
      if (command.kind === "test") setNotice(t("preferences.testSent"));
    } catch {
      setNotice(t("preferences.updateFailed"));
    } finally {
      setBusy(false);
    }
  };
  return <section className="im-preferences">
    <label className="im-silence-toggle">
      <input type="checkbox" data-testid="personal-notification-enabled" checked={preferences.enabled} disabled={busy}
        onChange={event => void run({ kind: "enabled", value: event.target.checked })} />
      <span>{t("preferences.desktopNotifications")}</span>
    </label>
    <p className="section-intro">{t("preferences.desktopIntro")}</p>
    <label className="im-silence-toggle">
      <input type="checkbox" data-testid="personal-notification-show-name" checked={preferences.showName} disabled={!preferences.enabled || busy}
        onChange={event => void run({ kind: "show-name", value: event.target.checked })} />
      <span>{t("preferences.showName")}</span>
    </label>
    <label className="im-silence-toggle">
      <input type="checkbox" data-testid="personal-notification-device-preview" checked={preferences.devicePreview} disabled={!preferences.enabled || busy}
        onChange={event => void run({ kind: "device-preview", value: event.target.checked })} />
      <span>{t("preferences.devicePreview")}</span>
    </label>
    <div className="im-notification-actions">
      <button type="button" className="im-secondary" data-testid="personal-notification-test" disabled={!preferences.enabled || busy}
        onClick={() => void run({ kind: "test" })}>{t("preferences.sendTest")}</button>
      <button type="button" className="im-text-button" data-testid="personal-notification-system" disabled={busy}
        onClick={() => void run({ kind: "system-settings" })}>{t("preferences.openSystem")}</button>
    </div>
    {notice && <p role="status" className="im-field-hint">{notice}</p>}
  </section>;
}
