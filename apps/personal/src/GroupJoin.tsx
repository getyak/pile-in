import "./group-join.css";
import { useI18n } from "./use-i18n";

export function GroupJoin({ name, time }: { name: string; time: number }) {
  const { locale } = useI18n();
  const suffix = locale === "ja" ? "がグループに参加しました" : locale === "zh-Hant" ? "加入了群組" :
    locale.startsWith("zh") ? "加入了群聊" : " joined the group";
  return <div className="group-join" data-testid="group-join" title={new Date(time).toLocaleString(locale)}>
    <bdi>{name}</bdi>{suffix}
  </div>;
}
