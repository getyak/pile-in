// Invisible control characters reach a reader as nothing and cannot be removed once they are stored, so every
// path that accepts text a person typed refuses them with this one rule. Tabs and newlines stay, because a
// reader can see and edit them; a vertical tab or a form feed does not survive a trim either, so it counts.
// Agent replies are not drafts: they keep their own handling instead of failing a finished job.
export const controlCharacterPattern = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
export const controlCharacterCode = 'invalid_message_control_characters';
export const hasControlCharacters = value => typeof value === 'string' && controlCharacterPattern.test(value);
export const stripControlCharacters = value => value.replace(new RegExp(controlCharacterPattern.source, 'gu'), '');
