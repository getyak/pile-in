import type { DatabaseSync } from "node:sqlite";
export function hasNativeBindings(db: DatabaseSync): boolean;
export function savedNativeWorkspace(directory: string): boolean;
