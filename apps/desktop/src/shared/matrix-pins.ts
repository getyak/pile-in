import type { MatrixEvent } from "matrix-js-sdk";

export const matrixPinnedEvents = "m.room.pinned_events";

export function isMatrixMessageId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 255 &&
    (/^\$[^\s/?#\p{C}]+$/u.test(value) || /^\$[A-Za-z0-9+/]{43}$/.test(value));
}

export function readMatrixPinnedIds(content: unknown): string[] {
  if (!content || typeof content !== "object" || !("pinned" in content) || !Array.isArray(content.pinned)) return [];
  return [...new Set(content.pinned.filter(isMatrixMessageId))];
}

export function changeMatrixPinnedIds(pins: readonly string[], eventId: string, active: boolean): string[] | undefined {
  if (pins.includes(eventId) === active) return;
  return active ? [...pins, eventId] : pins.filter(id => id !== eventId);
}

export function matrixPinnedStatePath(roomId: string) {
  return `/rooms/${encodeURIComponent(roomId)}/state/${matrixPinnedEvents}`;
}

export function matrixPinRedactionTarget(roomId: string, event: MatrixEvent): string | undefined {
  if (event.getRoomId() !== roomId || event.getWireType() !== "m.room.redaction" || event.isState() ||
      event.status !== null || !isMatrixMessageId(event.getId())) return;
  const target: unknown = event.event.redacts ?? event.getWireContent().redacts;
  return isMatrixMessageId(target) ? target : undefined;
}
