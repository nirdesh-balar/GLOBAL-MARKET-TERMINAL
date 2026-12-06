export function isEditingText(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input, textarea, select, [role="textbox"]'));
}

export function hasChartPopup() {
  return !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], .tool-more[open], .layout-menu');
}
