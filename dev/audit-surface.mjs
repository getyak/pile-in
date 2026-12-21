// Compare the properties used for scoring and activation, independent of the
// path to the screen, focused element, input contents and cosmetic classes.
export const surfaceKey = (url, { modal, controls }) => JSON.stringify([url, modal,
  controls.map(c => JSON.stringify([
    c.testid || c.css, c.tag, c.kind, c.buttonType, c.title, c.text, c.role, c.href, c.disabled, c.state,
    c.accessibleName, c.nameSource, c.iconOnly, c.focusable, c.tabIndex, c.focusRing,
    c.rect.width, c.rect.height, c.hit, c.pointerEvents, /\bselected\b/.test(c.className || ''),
  ])).sort(),
]);
