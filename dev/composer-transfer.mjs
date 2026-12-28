// Keep the operator's pasteboard untouched. A Finder copy can include both
// File objects and a text representation of their paths.
export function transferFiles(input, files, method = 'paste') {
  return input.evaluate((field, { files, method }) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'file:///private/synthetic-path');
    for (const { name, mimeType, data: bytes } of files) {
      data.items.add(new File([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], name, { type: mimeType }));
    }
    const init = { bubbles: true, cancelable: true };
    const event = method === 'paste' ? new ClipboardEvent('paste', { ...init, clipboardData: data })
      : new DragEvent('drop', { ...init, dataTransfer: data });
    if (field.dispatchEvent(event)) throw new Error('Composer did not consume file transfer');
  }, { method, files: files.map(({ name, mimeType, buffer }) => ({ name, mimeType, data: buffer.toString('base64') })) });
}
