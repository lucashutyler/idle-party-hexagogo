/** Global Privacy Control or Do Not Track. */
export function asksNotToBeTracked(): boolean {
  return (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true || navigator.doNotTrack === '1';
}
