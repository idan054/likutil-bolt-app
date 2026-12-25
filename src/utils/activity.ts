/** When someone last touched this screen. Counted from the page load, so a fresh page is never "resting". */
let touchedAt = Date.now();
let watching = false;

const watch = () => {
  if (watching || typeof window === "undefined" || !window.addEventListener) return;
  watching = true;
  const touch = () => { touchedAt = Date.now(); };
  for (const name of ["pointerdown", "keydown", "touchstart", "focus"]) {
    window.addEventListener(name, touch, { capture: true, passive: true });
  }
};

export const lastTouchAt = () => {
  watch();
  return touchedAt;
};
