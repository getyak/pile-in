import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { AtSign } from "lucide-react";
import { AgentMentionPicker } from "./AgentMentionPicker";
import { applyMention, filterMentions, mentionDetail, mentionQuery } from "./mention-search";
import { compareDirectoryContacts } from "./contact-directory.mjs";
import type { Contact, Thread } from "./types";
import { useI18n } from "./use-i18n";

// Both views of a local group address the same Agent by its handle.
// Restoring a draft or syncing it never changes which members are eligible.
export function useGroupMentions(thread: Thread | null | undefined, contacts: Contact[], input: RefObject<HTMLTextAreaElement | null>,
  composerText: string, change: (value: string) => void, limit: number) {
  const { t: translate } = useI18n();
  const selected = thread?.id;
  const [mentionIndex, setMentionIndex] = useState(0), [dismissedMention, setDismissedMention] = useState("");
  const [manualMention, setManualMention] = useState<string>();
  const [mentionCaretAtEnd, setMentionCaretAtEnd] = useState(true);
  const mentionText = mentionQuery(composerText);
  const mentionKey = `${selected}:${composerText}`;
  const mentionable = thread?.kind === "group" ? contacts.filter(c => c.kind === "agent" && thread.memberIds?.includes(c.id)) : [];
  // Two Agents can share a card name, so a row that would otherwise read the same says where it comes from.
  const mentionSameName = new Map<string, Contact[]>();
  for (const c of mentionable) mentionSameName.set(c.name, [...(mentionSameName.get(c.name) ?? []), c]);
  const mentionCandidates = manualMention === mentionKey ? mentionable.sort(compareDirectoryContacts) : mentionText !== undefined && mentionCaretAtEnd && dismissedMention !== mentionKey
    ? filterMentions(mentionable, mentionText).sort(compareDirectoryContacts) : [];
  function dismissMentions() {
    setManualMention(undefined);
    setDismissedMention(mentionKey);
  }
  function openMentions() {
    if (mentionCandidates.length > 0) { dismissMentions(); return; }
    setManualMention(mentionKey);
    setMentionIndex(0);
    input.current?.focus();
    input.current?.setSelectionRange(composerText.length, composerText.length);
  }
  const activeMention = Math.min(mentionIndex, mentionCandidates.length - 1);
  const activeMentionContact = mentionCandidates[activeMention];
  useEffect(() => { setMentionIndex(0); }, [selected, mentionText, mentionCandidates.length]);
  function selectMention(person: Contact) {
    const text = applyMention(composerText, person.handle);
    setManualMention(undefined);
    if (text.length <= limit) change(text);
    input.current?.focus();
  }
  const composerKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (mentionCandidates.length && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setMentionIndex((activeMention + (event.key === "ArrowDown" ? 1 : -1) + mentionCandidates.length) % mentionCandidates.length); return; }
      if (event.key === "Enter") { event.preventDefault(); if (!event.repeat && activeMentionContact) selectMention(activeMentionContact); return; }
      if (event.key === "Escape") { event.preventDefault(); dismissMentions(); return; }
    }
  };
  const selection = (element: HTMLTextAreaElement) =>
    setMentionCaretAtEnd(element.selectionStart === element.value.length && element.selectionEnd === element.value.length);
  return {
    picker: mentionCandidates.length > 0 && <AgentMentionPicker id="im-mention-list" label={translate("messenger.composer.mentionLabel")} candidates={mentionCandidates}
            activeIndex={activeMention} onHighlight={setMentionIndex} onChoose={selectMention} optionTestId={contact => `im-mention-${contact.id}`}
            optionDetail={contact => mentionDetail(contact, mentionSameName.get(contact.name) ?? [])}
            hint={translate("messenger.composer.mentionHint")} />,
    button: mentionable.length > 0 && <button className="im-icon" type="button" data-testid="im-mention-open"
                aria-label={translate("messenger.composer.mentionAgent")} title={translate("messenger.composer.mentionAgent")} aria-expanded={mentionCandidates.length > 0}
                aria-controls={mentionCandidates.length ? "im-mention-list" : undefined}
                onMouseDown={e => e.preventDefault()} onClick={openMentions}><AtSign size={18} aria-hidden="true" /></button>,
    keyDown: composerKeyDown,
    insertEmoji(value: string) { setMentionCaretAtEnd(false); change(value); },
    editor: {
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
        setManualMention(undefined);
        selection(event.target);
        change(event.target.value);
      },
      onSelect: (event: React.SyntheticEvent<HTMLTextAreaElement>) => selection(event.currentTarget),
      onBlur: () => setManualMention(undefined),
      "aria-autocomplete": thread?.kind === "group" ? "list" as const : undefined,
      "aria-controls": mentionCandidates.length ? "im-mention-list" : undefined,
      "aria-activedescendant": activeMentionContact ? "im-mention-list-" + activeMentionContact.id : undefined,
    },
  };
}
