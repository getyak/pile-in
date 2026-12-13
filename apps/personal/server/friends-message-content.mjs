import { APIError } from './store.mjs';
import { controlCharacterCode, hasControlCharacters } from './message-control.mjs';
import { t } from './i18n.mjs';

const invalidContent = () => new APIError(400, 'invalid_message_content', t('serverfriends.message.invalidContent'));
// Whitespace, control characters, zero-width and bidi format characters all render as nothing, so a message made
// only of them would reach the reader as an empty bubble.
const blank = /^[\s\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff]*$/;
export const hasVisibleText = value => typeof value === 'string' && !blank.test(value);
// The Agent side already refuses these, and a reader can neither see nor remove them once they are stored.
export { hasControlCharacters };
const controlCharacters = () => new APIError(400, controlCharacterCode, t('servercore.validation.messageControlCharacters'));
const mediaId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export function messageInput(input, textLimit, { typed = false } = {}) {
  if (input.content === undefined) {
    if (typed && hasControlCharacters(input.text)) throw controlCharacters();
    return { text: input.text };
  }
  const { content } = input;
  if (input.text !== undefined || content?.version !== 1 || !Array.isArray(content.parts) ||
      !content.parts.length || content.parts.length > 11 || Object.keys(content).length !== 2) {
    throw invalidContent();
  }

  const parts = [];
  const files = new Set();
  let text;
  for (const part of content.parts) {
    if (part?.type === 'text' && typeof part.text === 'string' && Object.keys(part).length === 2 && text === undefined) {
      if (part.text.length > textLimit) throw invalidContent();
      if (typed && hasControlCharacters(part.text)) throw controlCharacters();
      text = part.text.trim();
      // A text part that renders as nothing would silently change what the reader sees, so it is refused rather
      // than dropped, even when the message also carries media.
      if (!hasVisibleText(text)) throw invalidContent();
      parts.push({ type: 'text', text });
    } else if (part?.type === 'media' && typeof part.id === 'string' && mediaId.test(part.id) &&
        Object.keys(part).length === 2 && !files.has(part.id)) {
      files.add(part.id);
      parts.push({ type: 'media', id: part.id });
    } else {
      throw invalidContent();
    }
  }
  if (files.size > 10 || (!files.size && !text)) throw invalidContent();
  return { text: text || '[附件]', ...(files.size && { parts }) };
}

// A conversation list shows the last message on one line, so a picture reads as 图片 plus its caption and an
// attachment as 附件 instead of repeating the stored placeholder. An attached picture stores only its caption, so
// its kind comes from the file rather than from the text.
export function messagePreview(text, image, attachedImage, readContent) {
  const value = typeof text === 'string' ? text : '';
  if (image) return { kind: 'image', text: value.startsWith('[图片]\n') ? value.slice('[图片]\n'.length) : '' };
  if (attachedImage) {
    // The placeholder is also a valid caption, so only this value needs a lookup of the original parts.
    const placeholder = value === '[附件]' && !readContent?.()?.parts.some(part => part.type === 'text');
    return { kind: 'image', text: placeholder ? '' : value };
  }
  if (value === '[附件]') return { kind: 'file', text: '' };
  return { kind: 'text', text: value };
}

export function messageContent(text, image) {
  if (image) {
    const caption = text.startsWith('[图片]\n') ? text.slice('[图片]\n'.length) : '';
    return { version: 1, parts: [...(caption ? [{ type: 'text', text: caption }] : []), { type: 'image', ...image }] };
  }
  if (/^https?:\/\/[^\s\\\p{Cc}\p{Bidi_Control}]+$/iu.test(text)) {
    try {
      const url = new URL(text);
      if (url.hostname && !url.username && !url.password) {
        return { version: 1, parts: [{ type: 'link', url: text }] };
      }
    } catch { /* Preserve the original text if URL parsing fails. */ }
  }
  return { version: 1, parts: [{ type: 'text', text }] };
}

export function committedReceipt(clientId, messageId) {
  return { version: 1, state: 'committed', clientId, messageId };
}

export function wantsSendReceipt(input) {
  if (input.receiptVersion === undefined) return false;
  if (input.receiptVersion !== 1) throw new APIError(400, 'invalid_receipt_version', t('serverfriends.message.receiptVersion'));
  return true;
}
