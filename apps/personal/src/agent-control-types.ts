export type AgentGoal = { title?: string; text: string; status: "active" | "paused" | "completed" };
export type AgentSchedule = {
  enabled: boolean;
  mode: "interval" | "daily" | "autonomous" | "once" | "weekdays";
  at?: string;
  allowTools?: boolean;
  intervalMinutes: number;
  time: string;
  timeZone: string;
  maxRunsPerDay: number;
};
export type AgentControl = {
  contactId: string;
  planId?: string;
  plans?: AgentControl[];
  draft?: boolean;
  version: number;
  goal: AgentGoal;
  scheduler: AgentSchedule;
  supported: boolean;
  autonomousSupported: boolean;
  unsupportedReason: string;
  state: "idle" | "scheduled" | "queued" | "running" | "blocked" | "paused" | "completed";
  firstRunAt?: string; nextRunAt: string | null;
  lastRunAt?: string;
  lastReason?: string;
  runsToday: number;
  recentRuns: { trigger?: "manual" | "preview" | "timer"; runId: string; threadId: string; status: string; createdAt: string; error?: string }[];
};
