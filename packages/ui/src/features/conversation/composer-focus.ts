const OPEN_POPUP = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const TEXT_ENTRY = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

export function composerCanTakeFocus(editor: HTMLElement): boolean {
  if (!editor.isConnected || editor.getAttribute("contenteditable") !== "true") return false;
  if (editor.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
  if (!editor.checkVisibility({ visibilityProperty: true })) return false;
  const document = editor.ownerDocument;
  if (editor.contains(document.activeElement)) return false;
  return !document.querySelector(OPEN_POPUP);
}

export function shouldRestoreComposerFocus(editor: HTMLElement): boolean {
  if (!composerCanTakeFocus(editor)) return false;
  const document = editor.ownerDocument;
  const active = document.activeElement;
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed && !editor.contains(selection.anchorNode)) return false;
  if (!active || active === document.body || active === document.documentElement) return true;
  return !active.matches(TEXT_ENTRY) && !active.matches(":focus-visible");
}
