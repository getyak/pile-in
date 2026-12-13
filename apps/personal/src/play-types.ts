export type PlayTemplate = 'twin' | 'travel' | 'project';
export type PlayAction = { type: string; clientId?: string; [key: string]: unknown };
export type PlayParticipant = { id: string; name: string; isOwner: boolean };
export type PlayRoom = {
  id: string; template: PlayTemplate; title: string; brief: string; agentName: string; hostName: string;
  expiresAt: string; closed: boolean; version: number; remainingTurns: number; me?: PlayParticipant;
  participants: PlayParticipant[];
  messages: { id: string; actorId: string; name: string; role: string; text: string; createdAt: string }[];
  jobs: { id: string; actorId: string; status: string; error?: string }[];
  board: { choices: { id: string; label: string; votes: string[] }[]; tasks: { id: string; label: string; done: boolean }[]; notes: string; notesVersion: number };
};
export type PlayPreview = Pick<PlayRoom, 'id' | 'template' | 'title' | 'brief' | 'agentName' | 'hostName' | 'expiresAt'> & { participantCount: number };
export function acceptPlaySnapshot<T extends { id: string; version: number }>(current: T | null, next: T): T | null {
  return !current || current.id !== next.id || current.version > next.version ? current : next;
}
/**
 * The room templates. The copy is a message id the component resolves with the
 * active language; the persona stays in Chinese because it is an instruction
 * sent to the model, not interface copy.
 */
export const playCases = {
  twin: { mark: '🐻',
    ids: { title: 'playrooms.case.twin.title', subtitle: 'playrooms.case.twin.subtitle', tag: 'playrooms.case.twin.tag', prompt: 'playrooms.case.twin.prompt', brief: 'playrooms.case.twin.brief' },
    persona: '你是主人的 AI 分身，亲切、好奇，有一点幽默。明确说明自己是 AI，不冒充真人，不替主人作承诺。只依据公开背景认识主人；不确定的事坦白说。' },
  travel: { mark: '🏕️',
    ids: { title: 'playrooms.case.travel.title', subtitle: 'playrooms.case.travel.subtitle', tag: 'playrooms.case.travel.tag', prompt: 'playrooms.case.travel.prompt', brief: 'playrooms.case.travel.brief' },
    persona: '你是这群朋友的旅行搭子。轻松具体地帮大家比较选择，主动照顾预算、节奏和饮食限制。没有实时查询能力，不能编造票价、天气或订位结果。' },
  project: { mark: '🛠️',
    ids: { title: 'playrooms.case.project.title', subtitle: 'playrooms.case.project.subtitle', tag: 'playrooms.case.project.tag', prompt: 'playrooms.case.project.prompt', brief: 'playrooms.case.project.brief' },
    persona: '你是有创意又务实的共创搭子。帮助大家把模糊想法变成一份可动手的草稿和小分工。鼓励人补充自己的想法，不伪称已经编写、运行或发布软件。' },
} as const;
/** The two messages the shared error helper needs; the component resolves them. */
export type PlayErrorId = 'playrooms.error.offline' | 'playrooms.error.failed';
export const playError = (error: unknown, translate: (id: PlayErrorId) => string) => error instanceof Error ? /fetch|network|timeout|aborted/i.test(`${error.name} ${error.message}`) ? translate('playrooms.error.offline') : error.message : translate('playrooms.error.failed');
