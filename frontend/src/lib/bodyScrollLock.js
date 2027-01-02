let lockCount = 0;
let originalOverflow = '';
let originalOverscroll = '';

/**
 * Reference-counted body scroll lock so nested modals can open and close
 * in any order without leaving the page behind permanently stuck.
 */
export function acquireBodyScrollLock() {
  if (typeof document === 'undefined') return () => {};
  if (lockCount === 0) {
    originalOverflow = document.body.style.overflow;
    originalOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
  }
  lockCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0) {
      document.body.style.overflow = originalOverflow;
      document.body.style.overscrollBehavior = originalOverscroll;
    }
  };
}
