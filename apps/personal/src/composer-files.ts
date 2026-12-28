// Read the transfer synchronously. Chromium clears the file list when the event returns.
// A copied file can also carry a path, HTML or a fallback URL. Never paste those into the caption.
export function transferredFiles(data: Pick<DataTransfer, "files" | "items">) {
  const files = Array.from(data.files ?? []);
  if (files.length) return files;
  return Array.from(data.items ?? []).flatMap(item => {
    const file = item.kind === "file" && item.getAsFile();
    return file ? [file] : [];
  });
}
