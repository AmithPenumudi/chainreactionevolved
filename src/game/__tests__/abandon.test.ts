import { beforeEach, describe, expect, it } from "vitest";
import {
  ACTIVE_MATCH_KEY,
  markMatchInProgress,
  clearMatchInProgress,
  sanitizePendingLoss,
  settleAbandonedMatch,
} from "../abandon";
import {
  applyMatch,
  DEFAULT_PROFILE,
  loadProfile,
  saveProfile,
  type MatchOutcome,
} from "../profile";

beforeEach(() => window.localStorage.clear());

const outcome = (o: Partial<MatchOutcome> = {}): MatchOutcome => ({
  mode: "classic",
  won: false,
  players: 2,
  turns: 8,
  eliminations: 0,
  cellsCaptured: 2,
  explosions: 3,
  largestChain: 3,
  abilitiesUsed: 0,
  energyEarned: 0,
  energySpent: 0,
  abilityCounts: {},
  orbsPlaced: 4,
  portalTransfers: 0,
  amplifierExplosions: 0,
  powerTilesCaptured: 0,
  ...o,
});

/** A player on a 4-win streak. */
function seedStreak() {
  let p = DEFAULT_PROFILE;
  for (let i = 0; i < 4; i++) p = applyMatch(p, outcome({ won: true }));
  saveProfile(p);
  return p;
}

describe("leaving a match against bots", () => {
  it("a left-behind match is recorded as a loss and ends the streak", () => {
    const before = seedStreak();
    markMatchInProgress(outcome());
    expect(settleAbandonedMatch()).not.toBeNull();
    const after = loadProfile();
    expect(after.stats.classic.games).toBe(before.stats.classic.games + 1);
    expect(after.stats.classic.wins).toBe(before.stats.classic.wins);
    expect(after.currentStreak).toBe(0);
    expect(after.longestStreak).toBe(4);
    expect(after.recent[0].result).toBe("loss");
    expect(window.localStorage.getItem(ACTIVE_MATCH_KEY)).toBeNull();
  });

  it("is recorded once, however many times it is settled", () => {
    seedStreak();
    markMatchInProgress(outcome());
    settleAbandonedMatch();
    expect(settleAbandonedMatch()).toBeNull();
    expect(loadProfile().stats.classic.games).toBe(5);
  });

  it("pays no XP: leaving after one move is not a way to level up", () => {
    // Found on a device: Quick Play, one move, Back — repeated — took XP from 25 to 100.
    const before = seedStreak();
    markMatchInProgress(outcome({ eliminations: 3, largestChain: 12 }));
    settleAbandonedMatch();
    const after = loadProfile();
    expect(after.xp).toBe(before.xp);
    expect(after.recent[0].xp).toBe(0);
  });

  it("an edited marker cannot pay XP either", () => {
    window.localStorage.setItem(
      ACTIVE_MATCH_KEY,
      JSON.stringify({ ...outcome({ eliminations: 1e9 }), abandoned: false }),
    );
    settleAbandonedMatch();
    expect(loadProfile().xp).toBe(DEFAULT_PROFILE.xp);
  });

  it("a match that ended normally leaves nothing to settle", () => {
    markMatchInProgress(outcome());
    clearMatchInProgress();
    expect(settleAbandonedMatch()).toBeNull();
    expect(window.localStorage.getItem("cr-profile-v1")).toBeNull();
  });

  it("an edited marker cannot be turned into a win", () => {
    window.localStorage.setItem(ACTIVE_MATCH_KEY, JSON.stringify(outcome({ won: true })));
    settleAbandonedMatch();
    const p = loadProfile();
    expect(p.stats.classic.wins).toBe(0);
    expect(p.recent[0].result).toBe("loss");
  });

  it.each(["", "{", "null", "[]", '"x"', '{"mode":"chess"}', "5"])(
    "a damaged marker %j is discarded, not recorded",
    (raw) => {
      window.localStorage.setItem(ACTIVE_MATCH_KEY, raw);
      expect(settleAbandonedMatch()).toBeNull();
      expect(window.localStorage.getItem(ACTIVE_MATCH_KEY)).toBeNull();
      expect(window.localStorage.getItem("cr-profile-v1")).toBeNull();
    },
  );

  it("absurd numbers in a marker are bounded", () => {
    const o = sanitizePendingLoss({
      ...outcome(),
      eliminations: 1e300,
      explosions: -4,
      turns: "9",
    });
    expect(o!.eliminations).toBeLessThanOrEqual(1e9);
    expect(o!.explosions).toBe(0);
    expect(o!.turns).toBe(0);
  });

  it("storage that throws does not crash the settle", () => {
    const orig = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(settleAbandonedMatch()).toBeNull();
    } finally {
      Storage.prototype.getItem = orig;
    }
  });
});
