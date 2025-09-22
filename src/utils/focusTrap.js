// src/utils/focusTrap.js
export function trapFocus(container){
  const SELECTOR = 'a[href], button:not([disabled]), textarea, input, select, details[open] summary, [tabindex]:not([tabindex="-1"])';
  const getFocusable = () => Array.from(container.querySelectorAll(SELECTOR))
    .filter(el => el.offsetParent !== null || container === el); // visible or container itself

  const previouslyFocused = document.activeElement;
  function onKeydown(e){
    if (e.key !== 'Tab') return;
    const focusable = getFocusable();
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first){
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last){
      e.preventDefault();
      first.focus();
    }
  }
  container.addEventListener('keydown', onKeydown);
  // try move focus inside
  const focusable = getFocusable();
  if (focusable.length) {
    focusable[0].focus();
  } else {
    container.setAttribute('tabindex', '-1');
    container.focus();
  }

  return function release(){
    container.removeEventListener('keydown', onKeydown);
    if (previouslyFocused && previouslyFocused.focus) {
      try { previouslyFocused.focus(); } catch {}
    }
  }
}
