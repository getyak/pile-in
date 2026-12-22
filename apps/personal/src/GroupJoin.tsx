import "./group-join.css";
import { serverLabel } from "../../desktop/src/shared/group-directory";
import { Avatar, type AvatarContact } from "./ContactAvatar";
import { useI18n } from "./use-i18n";

export function GroupJoin({ name, time, server, avatar, onOpen }: {
  name: string; time: number; server?: string; avatar?: AvatarContact; onOpen?: (trigger: HTMLButtonElement) => void;
}) {
  const { locale, t } = useI18n();
  const shownServer = server ? serverLabel(server) : "";
  const suffix = locale === "ja" ? "がグループに参加しました" : locale === "zh-Hant" ? "加入了群組" :
    locale.startsWith("zh") ? "加入了群聊" : " joined the group";
  const person = <><Avatar contact={avatar} size="tiny" /><bdi>{name}</bdi></>;
  return <div className="group-join" data-testid="group-join" title={new Date(time).toLocaleString(locale)}>
    {onOpen && avatar
      ? <button type="button" className="group-join-person" data-testid="group-join-contact" aria-haspopup="dialog"
          aria-label={t("friends.chat.viewFriendCardOf", { name })} onClick={event => onOpen(event.currentTarget)}>{person}</button>
      : avatar ? <span className="group-join-person">{person}</span> : <bdi>{name}</bdi>}
    {server && <> · <bdi dir="ltr" title={shownServer === server ? undefined : server}>{shownServer}</bdi> </>}{suffix}
  </div>;
}
