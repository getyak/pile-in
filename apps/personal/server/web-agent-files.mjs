import { hasControlCharacters } from './message-control.mjs';

export const agentFileAccept = '.txt,.md,.csv,.tsv,.json,.log,.yaml,.yml';
const extensions = new Set(agentFileAccept.split(','));
const maxFileBytes = 8192;
const maxAttachmentBytes = 16384;
const encoder = new TextEncoder();

// The picker checks metadata before reading. Once decoded, both transports
// count the UTF-8 bytes of exactly the text that will be sent.
export function agentFileProblem(files, t) {
  if (files.length > 3) return t('webchat.file.count');
  let total = 0;
  for (const file of files) {
    if (file.name.length > 100 || /[\\/\u0000-\u001f\u007f]/u.test(file.name)) return t('webchat.file.name');
    const name = [...file.name].slice(0, 40).join('').trim() || t('webchat.file.default');
    if (!extensions.has(file.name.slice(file.name.lastIndexOf('.')).toLowerCase())) return t('webchat.file.type', { name });
    const decoded = typeof file.text === 'string';
    const size = decoded ? encoder.encode(file.text).byteLength : file.size;
    if (!size) return t('webchat.file.empty', { name });
    if (size > maxFileBytes) return t('webchat.file.size', { name, limit: maxFileBytes / 1024 });
    if (decoded && hasControlCharacters(file.text)) return t('webchat.file.content', { name });
    total += size;
    if (total > maxAttachmentBytes) return t('webchat.file.total', { limit: maxAttachmentBytes / 1024 });
  }
}
