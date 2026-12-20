import { dismissOnMessageMove, MessageTools } from "./MessageTools";
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { SmilePlus } from "lucide-react";
import thumbsUp from "./assets/reactions/thumbs-up.svg";
import heart from "./assets/reactions/heart.svg";
import laugh from "./assets/reactions/laugh.svg";
import celebrate from "./assets/reactions/celebrate.svg";
import thinking from "./assets/reactions/thinking.svg";
import eyes from "./assets/reactions/eyes.svg";
import check from "./assets/reactions/check.svg";
import { MATRIX_REACTION_EMOJI, type MatrixReactionEmoji } from "./matrix-contract";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import "./message-reactions.css";

// The artwork stays; each reaction names itself in the language on screen.
const artwork = new Map<string, { src: string; nameId: MessageId }>([
  ["👍", { src: thumbsUp, nameId: "chatmedia.emoji.name.like" }],
  ["❤️", { src: heart, nameId: "chatmedia.emoji.name.heart" }],
  ["😂", { src: laugh, nameId: "chatmedia.emoji.name.tears" }],
  ["🎉", { src: celebrate, nameId: "chatmedia.emoji.name.celebrate" }],
  ["🤔", { src: thinking, nameId: "chatmedia.emoji.name.thinking" }],
  ["👀", { src: eyes, nameId: "chatmedia.emoji.name.eyes" }],
  ["✅", { src: check, nameId: "chatmedia.emoji.name.done" }],
]);

type ReactionElement = { scope: "im" | "matrix" | "friends"; messageId: string; disabled?: boolean };
type ReactionActor = { emoji: string; name: string; own: boolean };

function ReactionIcon({ emoji }: { emoji: string }) {
  const icon = artwork.get(emoji === "❤" ? "❤️" : emoji);
  return icon
    ? <img className="im-reaction-icon" src={icon.src} alt="" draggable={false} />
    : <span className="im-reaction-icon" aria-hidden="true">{emoji}</span>;
}

export function MessageReactionPicker({ scope, messageId, disabled, selected, onSelect }: ReactionElement & {
  selected: (emoji: MatrixReactionEmoji) => boolean;
  onSelect: (emoji: MatrixReactionEmoji) => void | boolean | Promise<boolean>;
}) {
  useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const [portal, setPortal] = useState<HTMLElement>();
  const [open, setOpen] = useState(false);

  // A long message's midpoint may be offscreen. From the context menu,
  // anchor to the selected command before the menu returns to the bubble.
  const [command, setCommand] = useState<{ current: { getBoundingClientRect(): DOMRect } }>();
  const scrolledAway = useRef(false);
  useEffect(() => {
    const slot = trigger.current?.closest(".im-message-actions");
    if (!open || !slot) return;
    const close = () => {
      scrolledAway.current = true;
      setOpen(false);
    };
    if (command) {
      const controller = new AbortController();
      dismissOnMessageMove(slot, close, controller.signal);
      return () => controller.abort();
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry && !entry.isIntersecting) close();
    });
    observer.observe(slot);
    return () => observer.disconnect();
  }, [open, command]);

  function changeOpen(next: boolean) {
    if (next) {
      scrolledAway.current = false;
      const button = trigger.current;
      const rect = button?.closest(".message-tools-panel:popover-open") && button.getBoundingClientRect();
      setCommand(rect ? { current: { getBoundingClientRect: () => rect } } : undefined);
      setPortal(button?.closest<HTMLElement>("dialog[open]") ?? button?.closest<HTMLElement>(".im-app") ?? undefined);
    }
    setOpen(next);
  }

  return <Popover.Root open={open} onOpenChange={changeOpen}>
    {command && <Popover.Anchor virtualRef={command} />}
    <Popover.Trigger ref={trigger} className="im-reaction-trigger" type="button" aria-label={t("chatmedia.reaction.action.respond")}
      title={t("chatmedia.reaction.action.respond")} data-testid={`${scope}-react-${messageId}`}>
      <SmilePlus size={15} aria-hidden="true" />
    </Popover.Trigger>
    <Popover.Portal container={portal}>
      <Popover.Content className="im-reaction-popover" aria-label={t("chatmedia.reaction.group.label")} side="top" sideOffset={7}
        onCloseAutoFocus={event => {
          if (scrolledAway.current) event.preventDefault();
          else if (command) {
            event.preventDefault();
            if (document.activeElement === document.body) trigger.current?.focus({ preventScroll: true });
          }
        }}
        collisionPadding={10} collisionBoundary={portal?.tagName === "DIALOG" ? portal : undefined}
        data-testid={`${scope}-react-picker-${messageId}`} onKeyDown={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          const choices = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled")];
          const index = choices.findIndex(choice => choice === event.target);
          if (index === -1) return;
          event.preventDefault();
          const direction = event.key === "ArrowLeft" ? -1 : 1;
          choices[(index + direction + choices.length) % choices.length]?.focus();
        }}>
        {MATRIX_REACTION_EMOJI.map(emoji => {
          const nameId = artwork.get(emoji)?.nameId;
          const name = nameId ? t(nameId) : emoji;
          return <button type="button" key={emoji}
            aria-label={t("chatmedia.reaction.aria.label", { name })} title={nameId ? name : undefined}
            aria-pressed={selected(emoji)} data-testid={`${scope}-react-choice-${messageId}-${emoji}`} disabled={disabled}
            onClick={async () => {
              if (await onSelect(emoji) === false) return;
              setOpen(false);
            }}>
            <ReactionIcon emoji={emoji} />
          </button>; })}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function MessageReactionChips({ scope, messageId, disabled, actors, onSelect }: ReactionElement & {
  actors: readonly ReactionActor[];
  onSelect?: (emoji: string, active: boolean) => void;
}) {
  useI18n();
  if (!actors.length) return null;
  const groups = new Map<string, ReactionActor[]>();
  for (const actor of actors) {
    const group = groups.get(actor.emoji);
    if (group) group.push(actor);
    else groups.set(actor.emoji, [actor]);
  }
  return <div className="im-reactions" role="group" aria-label={t("chatmedia.reaction.group.title")} data-testid={`${scope}-reactions-${messageId}`}>
    {[...groups].map(([emoji, people]) => {
      const own = people.some(person => person.own);
      const names = people.map(person => person.own ? t("timeline.sender.you") : person.name).join(t("approvals.decision.listSeparator"));
      return <button type="button" className="im-reaction-chip" key={emoji} aria-pressed={own}
        aria-label={t("chatmedia.reaction.aria.actor", { names, emoji })} title={names} disabled={disabled || !onSelect}
        data-testid={`${scope}-reaction-${messageId}-${emoji}`} onClick={() => onSelect?.(emoji, !own)}>
        <ReactionIcon emoji={emoji} />
        {people.length > 1 && <span>{people.length}</span>}
      </button>;
    })}
  </div>;
}

export type TurnReactions = { questionReaction?: string; replyReaction?: string };
export type TurnReactionCommand = { jobId: string; part: "question" | "reply"; emoji: string | null };

export function TurnTools({ turn, part, save, reply, children }: {
  turn: TurnReactions & { id: string }; part: TurnReactionCommand["part"]; save?(command: TurnReactionCommand): Promise<boolean>;
  reply: ReactNode; children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const value = part === "question" ? turn.questionReaction : turn.replyReaction;
  const messageId = turn.id + "/" + part;
  const choose = async (emoji: string) => {
    if (!save || pending) return false;
    setPending(true);
    try { return await save({ jobId: turn.id, part, emoji: value === emoji ? null : emoji }); }
    finally { setPending(false); }
  };
  return <>
    <MessageTools>
      {reply}
      {save && <MessageReactionPicker scope="im" messageId={messageId} disabled={pending} selected={emoji => emoji === value} onSelect={choose} />}
      {children}
    </MessageTools>
    {save && value && <MessageReactionChips scope="im" messageId={messageId} disabled={pending}
      actors={[{ emoji: value, name: t("nav.me"), own: true }]} onSelect={emoji => void choose(emoji)} />}
  </>;
}
