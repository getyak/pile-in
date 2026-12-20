import { MessageTools } from "./MessageTools";
import { MessageActions } from "./MessageActions";
import { activeLocale, intlTag, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ChatWebLink } from "./ChatWebLink";
import { ChatBubble, CopyMessageButton } from "./ChatMessage";
import { Avatar } from "./ContactAvatar";
import { RichText } from "./Markdown";
import { sharedAgentPortrait, type SharedAgentCard } from "./SharedAgentProfile";
import type { AgentCardConversation } from "./received-agent-resume";

const date = (value: number) => new Date(value).toLocaleDateString(intlTag(activeLocale()), { month: "long", day: "numeric" });

export function AgentShareMessages({ card, messages, onProfile, onError, onCopied }: {
  card: SharedAgentCard;
  messages: AgentCardConversation["messages"];
  onProfile: () => void;
  onError: (message: string) => void;
  onCopied: () => void;
}) {
  useI18n();
  const portrait = sharedAgentPortrait(card);
  const addressOnly = navigator.userAgent.includes("AgentRoomCardWindow/");
  return <MessageActions scope={JSON.stringify([card.ownerName, card.name])}
    rows={messages.filter(message => message.status !== "withdrawn")}>{messages.map((message, index) => {
    const incoming = message.role === "agent";
    const day = message.createdAt ? date(message.createdAt) : null;
    const previousAt = messages[index - 1]?.createdAt;
    return <div key={message.id} className="agent-share-message-group">
      {day && (!previousAt || day !== date(previousAt)) && <div className="im-date"><span>{day}</span></div>}
      <ChatBubble incoming={incoming} label={incoming ? t("card.message.agentReply", { name: card.name }) : t("card.message.yours")}
        messageId={message.id} testId={`agent-share-message-${message.role}`}
        avatar={incoming && <button type="button" className="im-message-avatar" aria-label={t("card.message.viewCard")} onClick={onProfile}><Avatar contact={portrait} size="small" /></button>}
        actions={<MessageTools><CopyMessageButton messageId={message.id} text={message.text} onError={onError} onCopied={onCopied} /></MessageTools>}>
        <ChatWebLink text={message.text} addressOnly={addressOnly}>{incoming ? <RichText text={message.text} /> : <span className="agent-share-plain-message">{message.text}</span>}</ChatWebLink>
        {message.status === "withdrawn" && <small className="agent-share-message-receipt" data-testid="agent-share-message-withdrawn">{t("card.message.withdrawn")}</small>}
      </ChatBubble>
    </div>;
  })}</MessageActions>;
}
