export type AssistantEntry = {
  id: string;
  localAgentId: string;
  name: string;
  description: string;
  kind: "native" | "acp";
  installed: boolean;
  installedVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  installSupported: boolean;
  source: "system" | "managed" | null;
  path: string | null;
  repository: string | null;
  authors?: string[];
  website?: string | null;
  license?: string;
  licenseUrl?: string | null;
  hasIcon?: boolean;
  firstSeenAt?: string | null;
  runtimeRequired?: "npm" | "uv";
  reason?: string;
};

export type AssistantOperation = {
  id: string;
  agentId: string;
  action: "install" | "update";
  state: "queued" | "running" | "succeeded" | "failed" | "interrupted";
  version: string | null;
  progress: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
};

export type CatalogSource = { status: string; checkedAt: string | null; refreshing?: boolean; error?: string };
export type RemoteAgentEntry = {
  id: string;
  kind: "a2a";
  name: string;
  description: string;
  url: string;
  site?: string;
  featured?: boolean;
  skills?: { name: string; description?: string; examples?: string[] }[];
  requiresAuth?: boolean;
  paymentDeclared?: boolean;
  checkedAt?: string;
  unavailable?: boolean;
};

export type AssistantCatalog = {
  checkedAt: string;
  source: CatalogSource;
  remote?: { source: CatalogSource; entries: RemoteAgentEntry[] };
  entries: AssistantEntry[];
  operations: AssistantOperation[];
};
