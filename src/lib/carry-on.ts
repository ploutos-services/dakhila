// GOING ON WITHOUT SOMETHING, SAID: where a failure rightly does not stop
// the page or the act (a logo that did not load, a label from Google), the code calls this, which logs one line. It is
// the only way a caught error may be left unused.

/** Log that `missing` is missing and why, and go on. */
export function carryOn(error: unknown, missing: string): void {
  console.warn(`[went on without] ${missing}: ${error instanceof Error ? error.message : String(error)}`)
}
