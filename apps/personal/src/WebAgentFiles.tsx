import { t } from "@agentstudio/i18n";
import { Paperclip, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { agentFileProblem } from "../server/web-agent-files.mjs";

export type Attachment = { name: string; text: string };

export async function readAgentFiles(current: Attachment[], selection: File[]): Promise<{ error: string } | { added: Attachment[] }> {
  const problem = agentFileProblem([...current, ...selection], t);
  if (problem) return { error: problem };
  const added: Attachment[] = [];
  for (const file of selection) {
    const bytes = await file.arrayBuffer();
    try {
      added.push({ name: file.name, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) });
    } catch {
      return { error: t("webchat.file.content", { name: file.name }) };
    }
  }
  const error = agentFileProblem([...current, ...added], t);
  return error ? { error } : { added };
}

export function AgentFileList({ files, remove, focusComposer }: {
  files?: { name: string }[];
  remove?: (index: number) => void;
  focusComposer?: () => void;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const nextFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (nextFocus.current === null) return;
    const target = buttons.current[Math.min(nextFocus.current, (files?.length ?? 0) - 1)];
    nextFocus.current = null;
    if (target) target.focus();
    else focusComposer?.();
  }, [files, focusComposer]);
  if (!files?.length) return null;
  return <ul className="web-file-list" data-editable={remove ? true : undefined}>
    {files.map(({ name }, index) => {
      const label = t("webchat.file.remove", { name });
      const extension = name.lastIndexOf(".");
      return <li key={name + "/" + index}>
        <Paperclip size={14} aria-hidden="true" />
        {remove && extension > 0
          ? <bdi className="web-file-name" title={name}><span>{name.slice(0, extension)}</span>{name.slice(extension)}</bdi>
          : <bdi>{name}</bdi>}
        {remove && <button type="button" className="web-icon-button" ref={node => { buttons.current[index] = node; }}
          data-testid="web-agent-remove-file" aria-label={label} title={label} onClick={() => {
            nextFocus.current = index;
            remove(index);
          }}><X size={16} aria-hidden="true" /></button>}
      </li>;
    })}
  </ul>;
}
