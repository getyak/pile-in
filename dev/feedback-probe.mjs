// Measures how long a control takes to show visible feedback, counted from the
// click the user actually delivered. Playwright's own work before the click
// (scrolling into view, waiting for a stable box) is reported separately as
// preClick, so a slow harness never looks like a slow app, and changes that
// happen before the click lands are never counted as feedback.
export const installFeedbackProbe = () => {
  const probe = (window.__feedback = { armed: false, t0: 0, clickAt: null, first: null, count: 0 });
  document.addEventListener('click', () => {
    if (probe.armed && probe.clickAt === null) probe.clickAt = performance.now();
  }, true);
  new MutationObserver(() => {
    probe.count += 1;
    if (!probe.armed || probe.clickAt === null || probe.first !== null) return;
    probe.first = performance.now();
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
};

export const armFeedbackProbe = () => {
  const probe = window.__feedback;
  probe.armed = true;
  probe.t0 = performance.now();
  probe.clickAt = null;
  probe.first = null;
  probe.count = 0;
};

// True once the probe has seen the first change after the click, or the click never landed.
export const feedbackProbeSettled = () => window.__feedback.first !== null || window.__feedback.clickAt === null;

export const readFeedbackProbe = () => {
  const probe = window.__feedback;
  probe.armed = false;
  return {
    preClick: probe.clickAt === null ? null : Math.round(probe.clickAt - probe.t0),
    latency: probe.clickAt === null || probe.first === null ? null : Math.round(probe.first - probe.clickAt),
    mutations: probe.count,
  };
};
