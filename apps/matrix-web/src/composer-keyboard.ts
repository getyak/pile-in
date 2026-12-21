/** Some IMEs report 229 before compositionstart or immediately after compositionend. */
export function composerShortcut(event: KeyboardEvent, replying: boolean, enterSends = false) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return;
  if (event.key === 'Escape' && replying && !event.ctrlKey && !event.metaKey) return 'remove-reply';
  if (event.key === 'Enter' && (enterSends || event.ctrlKey || event.metaKey)) return event.repeat ? 'consume' : 'send';
}
