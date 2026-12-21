// Restoring the last open conversation must not mark anything read. Reads stay
// held until the user actually touches the window or selects a conversation.
export const restoredViewTouched = "agentroom:restored-view-touched";
let held = false;
let listening = false;

function install() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  const touch = () => { if (held) releaseRestoredReads(); };
  for (const name of ["pointerdown", "keydown", "touchstart", "wheel"]) {
    window.addEventListener(name, touch, { capture: true, passive: true });
  }
}

export function holdRestoredReads() {
  held = true;
  install();
}
export function releaseRestoredReads() {
  if (!held) return;
  held = false;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(restoredViewTouched));
}
export function restoredReadsHeld() { return held; }
