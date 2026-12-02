import { applyMatch, loadProfile, saveProfile, type MatchOutcome, type StatsMode } from "./profile";
import { applyOutcome, loadChallenges, saveChallenges } from "./challenges";

/*
 * Leaving a match against bots part-way counts as a loss.
 *
 * Without this, a match was recorded only when it reached a result, so backing out of a losing
 * game — or swiping the app away — kept a win streak alive and cost nothing. The rule applies only
 * when the player can be held to it: exactly one human against bots (pass-and-play has no single
 * "you" to charge), and only once they have made a move, so opening a match by mistake is free.
 *
 * It has to survive the app being killed, which no unmount handler sees. So while such a match is
 * running, the loss it would become is kept in storage, refreshed after every move, and removed
 * when the match ends normally. Whatever is still there at the next launch — or when the game
 * screen closes — is settled into the profile and challenges as a loss.
 */

export const ACTIVE_MATCH_KEY = "cr-active-match-v1";

const MODES: StatsMode[] = ["classic", "abilities", "arena"];
const MAX = 1_000_000_000;
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), MAX) : 0;

/** Rebuilds a stored pending loss. Anything unusable is discarded rather than recorded. */
export function sanitizePendingLoss(raw: unknown): MatchOutcome | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!MODES.includes(r.mode as StatsMode)) return null;
  const counts: Record<string, number> = {};
  if (r.abilityCounts && typeof r.abilityCounts === "object" && !Array.isArray(r.abilityCounts)) {
    for (const [k, v] of Object.entries(r.abilityCounts)) counts[k] = num(v);
  }
  return {
    mode: r.mode as StatsMode,
    // Whatever the stored copy says: a match that never reached a result is not a win.
    won: false,
    // Always set here, never trusted from storage: a left match pays no XP (see `xpForMatch`).
    abandoned: true,
    players: Math.max(2, num(r.players)),
    turns: num(r.turns),
    detail: typeof r.detail === "string" ? r.detail.slice(0, 64) : undefined,
    eliminations: num(r.eliminations),
    cellsCaptured: num(r.cellsCaptured),
    explosions: num(r.explosions),
    largestChain: num(r.largestChain),
    abilitiesUsed: num(r.abilitiesUsed),
    energyEarned: num(r.energyEarned),
    energySpent: num(r.energySpent),
    abilityCounts: counts,
    orbsPlaced: num(r.orbsPlaced),
    portalTransfers: num(r.portalTransfers),
    amplifierExplosions: num(r.amplifierExplosions),
    powerTilesCaptured: num(r.powerTilesCaptured),
  };
}

/** Records (or refreshes) the loss the running match becomes if it is left unfinished. */
export function markMatchInProgress(o: MatchOutcome): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACTIVE_MATCH_KEY, JSON.stringify({ ...o, won: false }));
  } catch {
    /* storage full or blocked: the match simply is not protected, which is the old behaviour */
  }
}

/** The running match ended normally (or became free to leave again, e.g. every move undone). */
export function clearMatchInProgress(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ACTIVE_MATCH_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Folds a left-behind match into stored progress as a loss, then forgets it. Works on storage
 * directly so it can run before the providers have loaded anything, and removes the marker
 * *first*, so running it twice — two providers, StrictMode, a crash halfway — records it once.
 * Returns the outcome it recorded, or null when there was nothing to settle.
 */
export function settleAbandonedMatch(): MatchOutcome | null {
  if (typeof window === "undefined") return null;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(ACTIVE_MATCH_KEY);
    if (raw === null) return null;
    window.localStorage.removeItem(ACTIVE_MATCH_KEY);
  } catch {
    return null;
  }
  let outcome: MatchOutcome | null;
  try {
    outcome = sanitizePendingLoss(JSON.parse(raw));
  } catch {
    outcome = null;
  }
  if (!outcome) return null;
  saveProfile(applyMatch(loadProfile(), outcome));
  saveChallenges(applyOutcome(loadChallenges(), outcome));
  return outcome;
}
