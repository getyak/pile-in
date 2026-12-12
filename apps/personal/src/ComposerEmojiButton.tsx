import { useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Smile } from "lucide-react";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { insertComposerEmoji, isComposerSendKey } from "./composer-emoji";
import "./composer-emoji.css";

// The glyphs stay; the names are message ids so every language reads its own.
const choices: readonly { glyph: string; nameId: MessageId }[] = [
  { glyph: "😊", nameId: "agentprofile.avatar.mouthSmile" }, { glyph: "😂", nameId: "chatmedia.emoji.name.tears" },
  { glyph: "❤️", nameId: "chatmedia.emoji.name.heart" }, { glyph: "🎉", nameId: "chatmedia.emoji.name.celebrate" },
  { glyph: "👍", nameId: "chatmedia.emoji.name.like" }, { glyph: "👍🏽", nameId: "chatmedia.emoji.name.likeMedium" },
  { glyph: "🤔", nameId: "chatmedia.emoji.name.thinking" }, { glyph: "👀", nameId: "chatmedia.emoji.name.eyes" },
  { glyph: "✅", nameId: "chatmedia.emoji.name.done" }, { glyph: "✨", nameId: "chatmedia.emoji.name.sparkles" },
  { glyph: "🇨🇳", nameId: "chatmedia.emoji.name.flagChina" }, { glyph: "👨‍👩‍👧‍👦", nameId: "chatmedia.emoji.name.family" },
];

export function ComposerEmojiButton({ input, onChange, disabled }: {
  input: RefObject<HTMLTextAreaElement | null>;
  onChange(value: string): void;
  disabled?: boolean;
}) {
  useI18n();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);

  function select(emoji: string) {
    const field = input.current;
    if (!field || disabled || field.disabled) return;
    const next = insertComposerEmoji(field.value, field.selectionStart, field.selectionEnd, emoji, field.maxLength);
    if (!next) { setFull(true); return; }
    onChange(next.value);
    setOpen(false);
    requestAnimationFrame(() => {
      if (input.current !== field || field.value !== next.value) return;
      field.focus();
      field.setSelectionRange(next.caret, next.caret);
    });
  }

  return <div className="composer-emoji" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    trigger.current?.focus();
  }}>
    <button className="im-icon composer-emoji-trigger" ref={trigger} type="button" disabled={disabled}
      aria-label={t("chatmedia.emoji.action.insert")} title={t("chatmedia.emoji.action.insert")} aria-expanded={open && !disabled} aria-controls={open && !disabled ? id : undefined}
      data-testid="im-composer-emoji" onClick={() => {
        setFull(false);
        setOpen(!open);
        if (!open) requestAnimationFrame(() => firstChoice.current?.focus());
      }}><Smile size={19} aria-hidden="true" /></button>
    {open && !disabled && <div className="composer-emoji-popover" id={id} role="group" aria-label={t("chatmedia.emoji.group.label")}>
      <div className="composer-emoji-choices">{choices.map(({ glyph, nameId }, index) =>
        <button type="button" key={glyph} ref={index === 0 ? firstChoice : undefined} aria-label={t(nameId)}
          data-testid={`im-composer-emoji-${glyph}`} onMouseDown={event => event.preventDefault()} onClick={() => select(glyph)}>{glyph}</button>)}</div>
      {full && <small role="status">{t("chatmedia.emoji.status.lengthLimit")}</small>}
    </div>}
  </div>;
}

export function submitComposerOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (!isComposerSendKey(event.nativeEvent)) return;
  event.preventDefault();
  if (event.repeat) return;
  const submit = event.currentTarget.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (submit?.disabled) return;
  event.currentTarget.form?.requestSubmit(submit ?? undefined);
}
