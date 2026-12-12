// This module is imported directly by a Node test, so it keeps its own copy of the rule and the test pins that copy
// to the shared composer rule instead of importing it across an extensionless path Node cannot resolve.
import { t } from "@agentstudio/i18n";

export const matrixAgentRequestLimit = 2000;

export interface MatrixAgentChecklist {
  name: string;
  text: string;
}

export async function readMatrixAgentChecklist(file: Pick<File, "name" | "size" | "arrayBuffer">): Promise<MatrixAgentChecklist> {
  if (!/\.(txt|md)$/i.test(file.name) || /[/\\\u0000-\u001f\u007f]/u.test(file.name) || file.name.length > 255) {
    throw new Error(t("matrixagents.chat.checklistFileType"));
  }
  if (file.size > matrixAgentRequestLimit * 4) throw new Error(t("matrixagents.chat.requestTooLong"));
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error(t("matrixagents.chat.checklistEncoding")); }
  if (!text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) {
    throw new Error(t("matrixagents.chat.checklistBodyInvalid"));
  }
  if (matrixAgentRequestText("", { name: file.name, text }).length > matrixAgentRequestLimit) {
    throw new Error(t("matrixagents.chat.requestTooLong"));
  }
  return { name: file.name, text };
}

export function matrixAgentRequestText(question: string, checklist?: MatrixAgentChecklist): string {
  const request = question.trim();
  if (!checklist) return request;
  const { name, text } = checklist;
  const fence = "`".repeat(Math.max(2, ...Array.from(`${name}\n${text}`.matchAll(/`+/g), match => match[0].length)) + 1);
  const preview = `参考清单正文\n\n${fence}\n文件 ${name}\n\n${text}${text.endsWith("\n") ? "" : "\n"}${fence}`;
  return request ? `${preview}\n\n${request}` : preview;
}
