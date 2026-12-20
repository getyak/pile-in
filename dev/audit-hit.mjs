// Hit testing for the button audit.
//
// A control that its scroll container clips out of view is not occluded: nothing is
// painted there, so elementFromPoint legitimately returns whatever sits behind the
// container. Sample only the part of a control that is actually visible, report a
// control with no visible part as offscreen, and keep real occlusion for the rest.
export const installAuditHit = () => {
  const targetOf = element => (['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) ? (element.closest('label') || element) : element);

  // The area a control can be painted in: the viewport, narrowed by every ancestor
  // that clips or scrolls its content.
  const clipOf = element => {
    let left = 0, top = 0, right = window.innerWidth, bottom = window.innerHeight;
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const rect = node.getBoundingClientRect();
      left = Math.max(left, rect.left); top = Math.max(top, rect.top);
      right = Math.min(right, rect.right); bottom = Math.min(bottom, rect.bottom);
    }
    return { left, top, right, bottom };
  };

  const visibleOf = element => {
    const target = targetOf(element);
    const rect = target.getBoundingClientRect();
    const clip = clipOf(target);
    const visible = {
      left: Math.max(rect.left, clip.left), top: Math.max(rect.top, clip.top),
      right: Math.min(rect.right, clip.right), bottom: Math.min(rect.bottom, clip.bottom),
    };
    return { target, rect, visible, width: visible.right - visible.left, height: visible.bottom - visible.top };
  };

  window.__auditTarget = targetOf;
  window.__auditNeedsScroll = element => {
    const target = targetOf(element);
    const rect = target.getBoundingClientRect();
    const clip = clipOf(target);
    return rect.top < clip.top - 0.5 || rect.bottom > clip.bottom + 0.5 || rect.left < clip.left - 0.5 || rect.right > clip.right + 0.5;
  };
  window.__auditHit = element => {
    const { target, visible, width, height } = visibleOf(element);
    if (width < 1 || height < 1) return { hit: 'offscreen', width: Math.max(0, width), height: Math.max(0, height) };
    const samples = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([fx, fy]) => {
      const top = document.elementFromPoint(visible.left + width * fx, visible.top + height * fy);
      return Boolean(top) && (top === element || top === target || element.contains(top) || target.contains(top));
    });
    return { hit: samples[0] ? (samples.every(Boolean) ? 'clear' : 'partial') : 'covered', width, height };
  };
};
