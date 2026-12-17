import "./group-join.css";
import { serverLabel } from "../../desktop/src/shared/group-directory";
import { useI18n } from "./use-i18n";

export function GroupJoin({ name, time, server }: { name: string; time: number; server?: string }) {
  const { locale } = useI18n();
  const shownServer = server ? serverLabel(server) : "";
  const suffix = locale === "ja" ? "がグループに参加しました" : locale === "zh-Hant" ? "加入了群組" :
    locale.startsWith("zh") ? "加入了群聊" : " joined the group";
  return <div className="group-join" data-testid="group-join" title={new Date(time).toLocaleString(locale)}>
    <bdi>{name}</bdi>{server && <> · <bdi dir="ltr" title={shownServer === server ? undefined : server}>{shownServer}</bdi> </>}{suffix}
  </div>;
}
