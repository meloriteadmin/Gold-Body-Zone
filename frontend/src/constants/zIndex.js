/**
 * Shared stacking-context z-index scale for the admin panel.
 * Keep in sync with Tailwind classes in components rendered via portals.
 */
export const Z_INDEX = {
  HEADER: 'z-30',
  SIDEBAR_BACKDROP: 'z-35',
  SIDEBAR: 'z-40',
  MODAL_OVERLAY: 'z-50',
  MODAL: 'z-[60]',
  NESTED_MODAL_OVERLAY: 'z-[70]',
  NESTED_MODAL: 'z-[75]',
  TOAST: 'z-[80]',
};
