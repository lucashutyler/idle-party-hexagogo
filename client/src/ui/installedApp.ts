/** Whether the game runs from the home screen or as an installed app, where other sites open in a browser of their own. */
export function isInstalledApp(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches ?? false;
}
