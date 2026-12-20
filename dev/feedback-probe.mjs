// First document mutation after click delivery. This is a timing proxy only:
// unrelated DOM changes can count and CSS-only feedback may have no mutation.
export const installFeedbackProbe = () => {
  const probe = (window.__feedback = { armed: false, t0: 0, clickAt: null, first: null, count: 0 });
  document.addEventListener('click', () => {
    if (probe.armed && probe.clickAt === null) probe.clickAt = performance.now();
  }, true);
  new MutationObserver(records => {
    if (!probe.armed || probe.clickAt === null) return;
    const now = performance.now();
    if (now - probe.clickAt > probe.windowMs) return;
    probe.count += records.length;
    probe.first ??= now;
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
};

export const armFeedbackProbe = (windowMs = 1000) => {
  const probe = window.__feedback;
  probe.windowMs = windowMs;
  probe.armed = true;
  probe.t0 = performance.now();
  probe.clickAt = null;
  probe.first = null;
  probe.count = 0;
};

export const feedbackProbeSettled = () => {
  const { first, clickAt, windowMs } = window.__feedback;
  return first !== null || clickAt === null || performance.now() - clickAt >= windowMs;
};

export const readFeedbackProbe = () => {
  const probe = window.__feedback;
  probe.armed = false;
  return {
    preClick: probe.clickAt === null ? null : Math.round(probe.clickAt - probe.t0),
    latency: probe.clickAt === null || probe.first === null ? null : Math.round(probe.first - probe.clickAt),
    mutations: probe.count,
  };
};
