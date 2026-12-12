import { useState, type ReactNode } from "react";
import { UserRound } from "lucide-react";
import { useI18n } from "./use-i18n";
import { MatrixAgentCard, MatrixSharedContactCard, type MatrixAgentCardContext } from "./MatrixAgentCard";
import { Modal } from "./ConversationPanels";
import { matrixDisplayMentionLabel, type MatrixDisplayMention } from "./matrix-mentions";
import type { MatrixContactCard } from "./matrix-contract";

export function MatrixPersonMention({ card }: { card: MatrixContactCard }) {
  const { t } = useI18n();
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  return <>
    <button type="button" className="matrix-mention-pill matrix-person-mention"
      data-testid="matrix-person-mention" aria-haspopup="dialog" onClick={event => setAnchor(event.currentTarget)}>
      <UserRound size={12} aria-hidden="true" /><span dir="auto">{"@" + card.name}</span>
    </button>
    {anchor && <Modal title={t("matrixagentcard.heading.contactCard")} className="im-dialog matrix-mention-profile" anchor={anchor} onClose={() => setAnchor(undefined)}>
      <MatrixSharedContactCard card={card} />
    </Modal>}
  </>;
}

export function MatrixMentionText({ text, mentions, context }: {
  text: string;
  mentions: readonly MatrixDisplayMention[];
  context: MatrixAgentCardContext;
}) {
  const content: ReactNode[] = [];
  let cursor = 0;
  for (const mention of mentions) {
    content.push(text.slice(cursor, mention.start));
    content.push(mention.kind === "person"
      ? <MatrixPersonMention key={mention.start} card={mention.card} />
      : <MatrixAgentCard key={mention.start} card={mention.card} context={context} mention />);
    cursor = mention.start + matrixDisplayMentionLabel(mention).length;
  }
  content.push(text.slice(cursor));
  return <>{content}</>;
}
