/**
 * Lets the screen on top intercept Back before the app navigates away.
 *
 * Back arrives as a `popstate`, which has already moved the browser history by the time anyone
 * hears about it. `Screens` asks the guard first; when the guard says it handled Back (closed a
 * panel, asked "leave match?"), `Screens` restores the history entry and stays where it is.
 *
 * One guard at a time, because only the top screen may claim Back. A screen registers it on mount
 * and clears it on unmount, and must return false for any Back it does not need — the guard also
 * sees the `popstate` that a deliberate exit (Menu, a confirmed leave) produces.
 */
type BackGuard = () => boolean;

let guard: BackGuard | null = null;

export function setBackGuard(fn: BackGuard | null): void {
  guard = fn;
}

/** True when the guard consumed this Back and navigation must not happen. */
export function runBackGuard(): boolean {
  try {
    return guard?.() ?? false;
  } catch {
    // A broken guard must never trap the player on a screen.
    return false;
  }
}
