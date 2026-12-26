// Whether a phone's on-screen keyboard is up, as data-keyboard on <html> (the `keyboard:` variant in
// app.css), so the tab bar can step aside instead of riding on top of the keyboard or showing
// through it. No browser says so directly: it is up while a text field has the focus and the
// visual viewport is clearly shorter than it was without one (iOS, Android's resizes-content,
// Telegram's webview, which shrinks the whole page). A hardware keyboard shrinks nothing, so the
// bar stays.

const SHRINK_PX = 120; // smaller changes are the browser's own bars coming and going

const TEXT = 'input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"], [type="button"], [type="submit"], [type="reset"]), textarea, [contenteditable]:not([contenteditable="false"])';

export function watchKeyboard() {
  const vv = window.visualViewport;
  if (!vv || !matchMedia("(pointer: coarse)").matches) return;
  // The full height, measured again when the width changes (the phone turned).
  let full = 0;
  let width = 0;
  const update = () => {
    const height = vv.height * vv.scale; // unchanged by pinch zoom
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      full = height;
    }
    const typing = document.activeElement instanceof Element && document.activeElement.matches(TEXT);
    if (!typing) full = Math.max(full, height);
    document.documentElement.toggleAttribute("data-keyboard", typing && height < full - SHRINK_PX);
  };
  vv.addEventListener("resize", update);
  document.addEventListener("focusin", update);
  // the focus moves on before the keyboard goes down; the resize then follows
  document.addEventListener("focusout", () => setTimeout(update, 0));
  update();
}

/** A live search's Enter (the keyboard's Search key): nothing to send, so the keyboard goes away and the results show. */
export function blurOnEnter(e: KeyboardEvent) {
  if (e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  (e.currentTarget as HTMLElement).blur();
}
