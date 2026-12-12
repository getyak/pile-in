import { t } from "@agentstudio/i18n";

export interface MatrixContactPreferences {
  alias?: string | null;
  note?: string | null;
  labels?: string[];
  pinned?: boolean;
  archived?: boolean;
}

export const matrixContactPreferenceFields = ["alias", "note", "labels", "pinned", "archived"] as const;
type PreferenceField = typeof matrixContactPreferenceFields[number];
export type MatrixContactPreferenceChange = {
  [Field in PreferenceField]: { field: Field; value: Exclude<MatrixContactPreferences[Field], undefined> };
}[PreferenceField];

export const matrixContactPreferenceLimits = { alias: 80, note: 512, labels: 12, label: 24 } as const;
export const matrixContactPreferencePrefix = "com.agentstudio.contact.preferences.v1";
const forbidden = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u;

function text(value: unknown, limit: number, multiline = false) {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > limit * 2 + 2) throw new Error(t("contactprefs.matrix.invalid"));
  const normalized = (multiline ? value.replaceAll("\r\n", "\n") : value).trim();
  if ([...normalized].length > limit || forbidden.test(multiline ? normalized.replaceAll("\n", "") : normalized)) {
    throw new Error(t("contactprefs.matrix.tooLong", { limit }));
  }
  return normalized || null;
}

export function matrixContactLabel(value: unknown) {
  const label = text(typeof value === "string" ? value.normalize("NFKC") : value, matrixContactPreferenceLimits.label);
  if (!label) throw new Error(t("contactprefs.matrix.labelRequired"));
  return label;
}

export function readMatrixContactPreferenceChange(input: unknown): MatrixContactPreferenceChange {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 2 ||
      !Object.hasOwn(input, "field") || !Object.hasOwn(input, "value")) throw new Error(t("contactprefs.matrix.invalid"));
  const { field, value } = input as Record<string, unknown>;
  switch (field) {
    case "alias":
      return { field, value: text(value, matrixContactPreferenceLimits.alias) };
    case "note":
      return { field, value: text(value, matrixContactPreferenceLimits.note, true) };
    case "labels": {
      if (!Array.isArray(value) || value.length > matrixContactPreferenceLimits.labels) throw new Error(t("contactprefs.matrix.tooManyLabels"));
      const labels = Array.from(value, matrixContactLabel);
      if (new Set(labels.map(label => label.toLowerCase())).size !== labels.length) throw new Error(t("contactprefs.matrix.duplicateLabel"));
      return { field, value: labels };
    }
    case "pinned":
    case "archived":
      if (typeof value === "boolean") return { field, value };
  }
  throw new Error(t("contactprefs.matrix.invalid"));
}

export async function matrixContactPreferenceKey(peerMxid: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(peerMxid)));
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${matrixContactPreferencePrefix}.${hex}`;
}

export function matrixContactPreferenceEventType(key: string, field: PreferenceField) {
  return `${key}.${field}`;
}

export function readMatrixContactPreferenceData(field: PreferenceField, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input) || !Object.hasOwn(input, "value")) return;
  try { return readMatrixContactPreferenceChange({ field, value: (input as { value: unknown }).value }); }
  catch { /* Ignore malformed records and preserve any existing local preference. */ }
}
