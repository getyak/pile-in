// Focus ring measurement shared by the button audit and its own acceptance check.
//
// A scripted focus() never matches :focus-visible once the pointer has been used, and CSSOM
// reports no longhand for a declaration whose colour comes from var(). Forcing the pseudo
// state through CDP measures the ring a keyboard user actually gets, including the
// :focus-within and :has(input:focus) indicator an ancestor draws for the control.

/** Runs in the page. Returns the indicator-relevant computed styles from the control upward. */
export const FOCUS_CHAIN = id => {
  const element = document.querySelector('[data-audit-id="' + id + '"]');
  if (!element) return null;
  const rows = [];
  let node = element;
  for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
    const style = getComputedStyle(node);
    rows.push({ outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineColor: style.outlineColor,
      outlineOffset: style.outlineOffset, boxShadow: style.boxShadow, borderTopColor: style.borderTopColor,
      backgroundColor: style.backgroundColor, textDecorationLine: style.textDecorationLine, opacity: style.opacity, visibility: style.visibility });
  }
  return rows;
};

const visibleOutline = row => row.outlineStyle !== 'none' && parseFloat(row.outlineWidth) > 0;

/**
 * Focus has to ADD an indicator. A plain before/after difference would report the selected row
 * losing its own shading as a ring, so only an outline that appears or changes, a shadow that
 * appears, or a changed border, background, decoration or visibility counts.
 */
export const RINGED = (base, focused) => Boolean(base && focused) && base.some((row, index) => {
  const next = focused[index];
  if (!next) return false;
  if (visibleOutline(next) && (!visibleOutline(row) || next.outlineStyle !== row.outlineStyle
    || next.outlineWidth !== row.outlineWidth || next.outlineColor !== row.outlineColor
    || next.outlineOffset !== row.outlineOffset)) return true;
  if (next.boxShadow !== 'none' && row.boxShadow === 'none') return true;
  return ['borderTopColor', 'backgroundColor', 'textDecorationLine', 'opacity', 'visibility'].some(name => next[name] !== row[name]);
});

/**
 * Marks each focusable control, forces focus on it one at a time and records whether a ring
 * appears. Controls must already carry `control.index`; `control.focusRing` becomes true, false
 * or null when the control cannot be measured.
 */
export const measureFocusRings = async (page, controls) => {
  const cdp = await page.context().newCDPSession(page);
  // A transition would hand back a mid-flight value that never settles into the final style.
  const freeze = await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' }).catch(() => null);
  // A page that focuses a field on mount would otherwise measure a control that already
  // shows its ring, which reads as no change at all. The baseline has to be unfocused.
  const previous = await page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) return null;
    const id = active.getAttribute('data-audit-id');
    active.blur?.();
    return id;
  }).catch(() => null);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    for (const control of controls) {
      control.focusRing = null;
      if (!control.focusable) continue;
      const id = String(control.index);
      const baseline = await page.evaluate(FOCUS_CHAIN, id);
      if (baseline === null) continue;
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-audit-id="' + id + '"]' });
      if (!nodeId) continue;
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] });
      try {
        const focused = await page.evaluate(FOCUS_CHAIN, id);
        if (focused) control.focusRing = RINGED(baseline, focused);
      } finally {
        await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
      }
    }
  } catch (error) {
    console.log('focus ring measurement unavailable: ' + error.message.split('\n')[0]);
  } finally {
    if (previous) await page.evaluate(id => document.querySelector('[data-audit-id="' + id + '"]')?.focus?.({ preventScroll: true }), previous).catch(() => {});
    await page.evaluate(() => document.querySelectorAll('[data-audit-id]').forEach(element => element.removeAttribute('data-audit-id'))).catch(() => {});
    if (freeze) await freeze.evaluate(element => element.remove()).catch(() => {});
    await cdp.detach().catch(() => {});
  }
};
