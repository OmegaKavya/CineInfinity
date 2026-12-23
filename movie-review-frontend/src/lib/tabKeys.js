/**
 * Arrow, Home and End keys for a tablist. Only the selected tab is a stop for
 * the Tab key, so these are how the others are reached.
 */
export function onTabKeys(event) {
  const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')];
  const at = tabs.indexOf(event.target);
  const to = {
    ArrowRight: (at + 1) % tabs.length,
    ArrowLeft: (at - 1 + tabs.length) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  }[event.key];
  if (at < 0 || to === undefined) return;
  event.preventDefault();
  tabs[to].focus();
  tabs[to].click();
}
