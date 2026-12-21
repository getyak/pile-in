import { useFriendsAccount } from "./FriendsAccount";
import type { FriendsState } from "./Friends";
import { FriendsSignIn } from "./FriendsSignIn";
import { Modal } from "./Modal";
import { useI18n } from "./use-i18n";

export function ComputerSignIn({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { state, error, refresh, setState } = useFriendsAccount();
  return <Modal title={t("runner.mac.title")} className="im-dialog im-friends-dialog" onClose={onClose}>
    <div className="friends-panel" data-testid="im-computer-sign-in">
      <p>{t("runner.mac.signIn")}</p>
      {error ? <><p role="alert">{error}</p><button type="button" className="friends-button" onClick={() => void refresh({ fresh: true })}>{t("common.retry")}</button></>
        : !state ? <p role="status">{t("webworkspace.loading.page")}</p>
        : <FriendsSignIn<FriendsState> available={state.enabled && state.auth?.available === true} providers={state.auth?.providers}
          origin={state.origin} focusOnMount onSignedIn={setState} />}
    </div>
  </Modal>;
}
