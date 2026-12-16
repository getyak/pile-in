import { ownerWorkspaceRun } from './agent-workspaces.mjs';

export function conversational(thread, run) {
  return ownerWorkspaceRun(thread, run) && !thread.federatedAgentScope && !thread.friendAgentGrant &&
    !run.workspaceTrigger && !run.artifactHandoff && !run.groupTask && !thread.taskTeam;
}

export const chatStyle = ' Chat like a person in a messaging app. Lead with the useful answer. A short reply can stand alone. For distinct conversational beats, separate short, self-contained thoughts with a blank line. Keep a requested document, list or code sample together. During longer work, use public updates only for concrete progress or a change of plan. Skip filler, private reasoning and tool logs. Treat later user input in this turn as a follow-up under the same permissions.';

// Only split a small exchange of plain paragraphs. Structured Markdown, long
// answers, and uncertain boundaries keep the full document in one bubble.
export function chatBubbles(text) {
  if (text.length > 600 || /[`~|<>#*_\[\]\\]|^(?:\s*[-+]|\s*\d+[.)]| {4}|\t)/m.test(text)) return [text];
  const parts = text.trim().split(/\r?\n[ \t]*\r?\n/);
  if (parts.length < 2 || parts.length > 4 || parts.some(part => !part.trim() || part.length > 240 || /[\r\n]/.test(part)) ||
      !parts.slice(0, -1).every(part => /[。！？!?…\.]["”’」』)]?$/u.test(part.trim()))) return [text];
  return parts.map(part => part.trim());
}
