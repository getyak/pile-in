import { createContext, useContext } from "react";
import type { Bootstrap, Contact } from "./types";
import type { LocalDraftRecord, LocalIntent, LocalIntentKind, LocalIntentResolution, LocalOverlay } from "./local-first";

export type LocalFirstContextValue = {
  ready: boolean;
  available: boolean;
  warning: string;
  identity?: { origin: string; actorCode: string };
  overlay: LocalOverlay;
  intents: LocalIntent[];
  drafts: Record<string, LocalDraftRecord>;
  ui: Record<string, unknown> | null;
  // Which account (or "device") the current ui snapshot belongs to.
  uiOwner: string;
  cache: { bootstrap?: Bootstrap; contacts?: Contact[] };
  enqueue(kind: LocalIntentKind, targetKey: string, payload: Record<string, unknown>, id?: string):
    Promise<{ intent?: LocalIntent; ignored?: boolean } | null>;
  resolve(id: string, state: LocalIntentResolution, error?: string): Promise<void>;
  requeue(id: string): Promise<{ intents?: LocalIntent[] } | null>;
  saveUi(ui: Record<string, unknown>): Promise<boolean>;
  saveDraft(key: string, draft: LocalDraftRecord | null): Promise<boolean>;
  warn(message: string): void;
  clearWarning(): void;
};

export const LocalFirstContext = createContext<LocalFirstContextValue | null>(null);

export function useLocalFirst() {
  return useContext(LocalFirstContext);
}
