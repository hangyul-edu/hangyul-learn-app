/**
 * Stands in for a screen whose code is still being fetched (App.tsx loads
 * most screens on demand): an empty frame in the page background, so a cold
 * open of a lazy address shows the frame rather than nothing. In-app
 * navigation rarely shows it — the router keeps the current screen up until
 * the next one's code has arrived.
 */
export function ScreenFallback() {
  return <div className="screen" aria-busy="true" />;
}
