import { Avatar, type AvatarContact } from "./ContactAvatar";
import { useI18n } from "./use-i18n";

export function GroupAvatarEditor({ members }: { members: readonly AvatarContact[] }) {
  const { t } = useI18n();
  return <div className="im-group-avatar-editor" data-testid="im-group-avatar-editor">
    <div className="im-group-avatar-heading">
      <div className="im-group-avatar-preview" data-testid="im-group-avatar-preview"><Avatar group members={members} size="hero" /></div>
      <div className="im-group-avatar-copy"><strong>{t("contacts.group.avatarHeading")}</strong><span>{t("contacts.group.avatarHint")}</span></div>
    </div>
  </div>;
}
