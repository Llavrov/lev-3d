/** Render only on demand while paused; limit demonstration FPS and cancel the loop in hidden tabs. */
export function createRenderLoop({ frame, active, visible = () => !document.hidden, fps = 30,
  request = requestAnimationFrame, cancel = cancelAnimationFrame }) {
  let pending = null, dirty = false, previous = null;
  function schedule() { if (pending === null && visible()) pending = request(step); }
  function step(now) {
    pending = null;
    if (!visible()) { previous = null; return; }
    const moving = active();
    if (dirty || previous === null || now - previous >= 1000 / fps - .5) {
      const dt = previous === null ? 0 : Math.min(.1, (now - previous) / 1000);
      dirty = false; previous = now; frame(dt);
    }
    if (moving || dirty) schedule(); else previous = null;
  }
  return {
    invalidate() { dirty = true; schedule(); },
    visibility() {
      if (pending !== null) cancel(pending);
      pending = null; previous = null;
      if (visible()) { dirty = true; schedule(); }
    },
    dispose() { if (pending !== null) cancel(pending); pending = null; },
  };
}
