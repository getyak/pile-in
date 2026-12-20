// Scoring rules for the button audit. Kept free of Playwright and DOM access so the
// rules can be unit tested on their own; dev/button-audit.mjs imports scoreControl.

const weights = { size: 0.2, hit: 0.2, name: 0.2, keyboard: 0.15, feedback: 0.25 };

// aria-label/aria-labelledby, an associated <label> and the control's own text are the
// names a screen reader announces. alt, title, placeholder and value are fallbacks,
// so they stay one step lower.
const announced = new Set(['aria', 'label', 'text']);

export const scoreControl = (control, clicked) => {
  const min = Math.min(control.rect.width, control.rect.height);
  const dims = {
    size: min >= 44 ? 5 : min >= 36 ? 4 : min >= 28 ? 3 : min >= 20 ? 2 : 1,
    // An offscreen control has no hit area to judge, so it is left unscored.
    ...(control.hit === 'offscreen' || control.hit === 'unmeasured' ? {} : { hit: control.hit === 'clear' || control.hit === 'hover-revealed' || control.hit === 'focus-revealed' ? 5 : control.hit === 'partial' ? 2 : 1 }),
    name: !control.accessibleName ? 1 : control.accessibleName.length < 2 ? 2 : control.iconOnly && control.nameSource === 'text' ? 3 : announced.has(control.nameSource) ? 5 : 4,
    // A disabled control cannot take focus by design, so keyboard reachability is not
    // a defect to score. The issue list already leaves disabled controls out for the
    // same reason; scoring now agrees with it.
    ...(control.disabled && !control.focusable
      ? {}
      : !control.focusable || control.focusRing != null
        ? { keyboard: !control.focusable ? 1 : control.focusRing ? 5 : 3 }
        : {}),
  };
  // A control that already declares itself current must not change anything when it is pressed again, so that click has no feedback to score.
  const expectedNoop = clicked && control.outcome === 'none' && control.noopExpected;
  if (clicked && !expectedNoop) dims.feedback = control.outcome === 'none' ? 1 : control.latency === null ? 3 : control.latency <= 120 ? 5 : control.latency <= 400 ? 4 : control.latency <= 1000 ? 3 : 2;
  const total = Object.keys(dims).reduce((sum, key) => sum + dims[key] * weights[key], 0);
  const weight = Object.keys(dims).reduce((sum, key) => sum + weights[key], 0);
  return { dims, score: Math.round((total / weight) * 20) };
};
