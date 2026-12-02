import { beforeEach, describe, expect, it } from "vitest";
import {
  applySolve,
  loadPuzzleProgress,
  PUZZLES,
  sanitizePuzzleProgress,
  type PuzzleProgress,
} from "../puzzles";
import { cleanUsername, loadProfile, sanitizeProfile, DEFAULT_PROFILE } from "../profile";
import { freshState, loadChallenges } from "../challenges";
import {
  EMPTY_DATA,
  mergeData,
  sanitizePlayerData,
  syncProgress,
  type PlayerData,
  type RemoteStore,
} from "../sync/sync";

/*
 * A player who edits their own save — localStorage through DevTools on the web build, a backup
 * restore on Android, or their own cloud row through the session token the app already holds.
 * Progression is cosmetic, so the goal is not to make cheating impossible; it is that no edit can
 * crash the app, wedge sync, or turn into a payout bigger than the edit itself.
 */

beforeEach(() => window.localStorage.clear());

const puzzle = PUZZLES[0];

describe("puzzle records", () => {
  it("a negative xpAwarded cannot be cashed in by replaying the puzzle", () => {
    // `applySolve` pays `earned - xpAwarded`. A record edited to a huge negative number paid out
    // that much XP on the next solve.
    window.localStorage.setItem(
      "cr_puzzles_v1",
      JSON.stringify({ [puzzle.id]: { medal: "bronze", bestMoves: 3, xpAwarded: -1e9 } }),
    );
    const progress = loadPuzzleProgress();
    const { xpGained } = applySolve(progress, puzzle, puzzle.medals.gold, "gold");
    expect(xpGained).toBeLessThanOrEqual(puzzle.xp * 3);
    expect(xpGained).toBeGreaterThan(0);
  });

  it("drops records that could not describe a solve", () => {
    const raw = {
      zero: { medal: "gold", bestMoves: 0, xpAwarded: 10 },
      negative: { medal: "gold", bestMoves: -2, xpAwarded: 10 },
      fraction: { medal: "gold", bestMoves: 1.5, xpAwarded: 10 },
      negxp: { medal: "gold", bestMoves: 1, xpAwarded: -1 },
      nan: { medal: "gold", bestMoves: 1, xpAwarded: "NaN" },
      platinum: { medal: "platinum", bestMoves: 1, xpAwarded: 10 },
      nullRec: null,
      arrayRec: [1, 2],
      good: { medal: "silver", bestMoves: 2, xpAwarded: 40 },
    };
    expect(sanitizePuzzleProgress(raw)).toEqual({
      good: { medal: "silver", bestMoves: 2, xpAwarded: 40 },
    });
  });

  it("a solved puzzle never pays twice, however often it is replayed", () => {
    let progress: PuzzleProgress = {};
    let total = 0;
    for (let i = 0; i < 20; i++) {
      const r = applySolve(progress, puzzle, puzzle.medals.gold, "gold");
      progress = sanitizePuzzleProgress(JSON.parse(JSON.stringify(r.progress)));
      total += r.xpGained;
    }
    expect(total).toBe(applySolve({}, puzzle, puzzle.medals.gold, "gold").xpGained);
  });
});

describe("profile edits", () => {
  it("absurd numbers are capped, not trusted", () => {
    const p = sanitizeProfile({
      xp: 1e308,
      currentStreak: -5,
      longestStreak: "99",
      stats: { classic: { games: Infinity, wins: -1, abilityCounts: { x: 1e300 } } },
    });
    expect(p.xp).toBeLessThanOrEqual(1e9);
    expect(p.currentStreak).toBe(0);
    expect(p.longestStreak).toBe(0);
    expect(p.stats.classic.games).toBe(0);
    expect(p.stats.classic.wins).toBe(0);
    expect(p.stats.classic.abilityCounts.x).toBeLessThanOrEqual(1e9);
  });

  it("prototype keys in a hand-edited save stay plain data", () => {
    window.localStorage.setItem(
      "cr-profile-v1",
      '{"__proto__":{"xp":5},"constructor":{"prototype":{"polluted":true}},"xp":10}',
    );
    const p = loadProfile();
    expect(p.xp).toBe(10);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).xp).toBeUndefined();
  });

  it("an enormous save does not hang or crash the load", () => {
    const recent = Array.from({ length: 50_000 }, (_, i) => ({
      id: `m${i}`,
      at: i,
      mode: "classic",
      result: "win",
      xp: 1,
    }));
    window.localStorage.setItem(
      "cr-profile-v1",
      JSON.stringify({ username: "x".repeat(100_000), recent }),
    );
    const p = loadProfile();
    expect(p.recent.length).toBeLessThanOrEqual(5);
    expect(p.username.length).toBeLessThanOrEqual(24);
  });
});

describe("display names", () => {
  it.each([
    ["   ", ""],
    ["​​​", ""],
    ["‮evil", "evil"],
    ["tab\there\nnewline", "tab here newline"],
    ["  spaced   out  ", "spaced out"],
  ])("cleans %j", (raw, clean) => {
    expect(cleanUsername(raw)).toBe(clean);
  });

  it("caps by characters, never splitting an emoji into a lone surrogate", () => {
    const name = cleanUsername("😀".repeat(30));
    expect(Array.from(name)).toHaveLength(16);
    expect(name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(cleanUsername("👨‍👩‍👧 fam")).toBe("👨‍👩‍👧 fam");
  });

  it("caps by what a player sees as one character, never splitting a flag or a family", () => {
    // Found on a device: "🔥👨‍👩‍👧‍👦🇮🇳😀…" saved as "🔥👨‍👩‍👧‍👦🇮", a lone regional indicator.
    const family = "👨‍👩‍👧‍👦";
    expect(cleanUsername("🇮🇳".repeat(20))).toBe("🇮🇳".repeat(16));
    expect(cleanUsername(family.repeat(20))).toBe(family.repeat(16));
    expect(cleanUsername("A".repeat(15) + "🇮🇳🇮🇳")).toBe("A".repeat(15) + "🇮🇳");
  });

  it("a stored name of only invisible characters falls back to the default", () => {
    expect(sanitizeProfile({ username: "​⁠" }).username).toBe(DEFAULT_PROFILE.username);
  });
});

describe("challenge edits", () => {
  it("unknown ids, wrong types and negative progress are dropped on load", () => {
    window.localStorage.setItem(
      "cr-challenges-v1",
      JSON.stringify({
        ...freshState(),
        progress: { "m-chain-1": -50, "m-chain-2": "lots", ok: 3 },
        claimed: { "m-chain-1": "yes", "m-chain-3": 1 },
        xpClaimed: -10,
        dailyIds: ["made-up-1", "made-up-2", "made-up-3"],
      }),
    );
    const s = loadChallenges();
    expect(s.progress["m-chain-1"]).toBeUndefined();
    expect(s.progress["m-chain-2"]).toBeUndefined();
    expect(s.claimed).toEqual({});
    expect(s.xpClaimed).toBe(0);
    expect(s.dailyIds).not.toContain("made-up-1");
  });
});

describe("a hostile or damaged cloud row", () => {
  // Every shape the `player_data` row could hold if an older build, a partial write or the player
  // themselves (it is their row, readable and writable with their own token) put it there.
  const ROWS: unknown[] = [
    null,
    {},
    { profile: null, puzzles: null, challenges: null },
    { puzzles: [] },
    { puzzles: "abc" },
    { puzzles: { [puzzle.id]: null } },
    { puzzles: { [puzzle.id]: { medal: "gold" } } },
    { puzzles: { [puzzle.id]: { medal: "gold", bestMoves: 1, xpAwarded: -1e9 } } },
    { challenges: { claimed: null, progress: "x", sets: [1], dailyKey: 5 } },
    { challenges: { claimed: [true], progress: { a: -1 }, xpClaimed: "1" } },
    { profile: { xp: "1e9", stats: [] }, challenges: [] },
  ];

  const local: PlayerData = {
    profile: { ...DEFAULT_PROFILE, xp: 500 },
    puzzles: { [puzzle.id]: { medal: "silver", bestMoves: 3, xpAwarded: 20 } },
    challenges: freshState(),
  };

  it.each(ROWS.map((r) => [JSON.stringify(r), r]))(
    "%s is sanitised before it is merged",
    (_, row) => {
      const remote = sanitizePlayerData(row);
      const merged = mergeData(local, remote);
      // Local progress never goes backwards because of the remote side.
      expect(merged.profile.xp).toBeGreaterThanOrEqual(500);
      expect(merged.puzzles[puzzle.id]).toBeDefined();
      for (const rec of Object.values(merged.puzzles)) {
        expect(rec.xpAwarded).toBeGreaterThanOrEqual(0);
        expect(rec.bestMoves).toBeGreaterThanOrEqual(1);
      }
      expect(typeof merged.challenges.claimed).toBe("object");
    },
  );

  it("a null `claimed` used to make every sync throw — now sync carries on", async () => {
    // Before the row was sanitised, this made `mergeChallengeState` throw a TypeError on every
    // pass, and the row that caused it stayed put, so the player never synced again.
    const raw = { challenges: { ...freshState(), claimed: null } };
    expect(() => mergeData(local, { ...EMPTY_DATA, ...(raw as unknown as PlayerData) })).toThrow();

    const written: PlayerData[] = [];
    const store: RemoteStore = {
      read: async () => sanitizePlayerData(raw),
      write: async (_id, data) => {
        written.push(data);
      },
    };
    expect(await syncProgress(store, "me", local)).not.toBeNull();
    expect(written).toHaveLength(1);
  });

  it("a half-written puzzle record no longer erases the player's own record", () => {
    // Unsanitised, `{ medal: "gold" }` won the medal comparison and merged to `bestMoves: NaN`,
    // which the local loader then dropped — the puzzle this device had solved simply vanished.
    const raw = { puzzles: { [puzzle.id]: { medal: "gold" } } };
    const before = mergeData(local, { ...EMPTY_DATA, ...(raw as unknown as PlayerData) });
    expect(sanitizePuzzleProgress(JSON.parse(JSON.stringify(before.puzzles)))).toEqual({});

    const after = mergeData(local, sanitizePlayerData(raw));
    expect(after.puzzles[puzzle.id]).toEqual(local.puzzles[puzzle.id]);
  });

  it("a merge that throws anyway abandons the pass instead of rejecting", async () => {
    const store: RemoteStore = {
      // Not sanitised: simulates a store that hands back something the merge cannot handle.
      read: async () =>
        ({
          ...EMPTY_DATA,
          challenges: { ...freshState(), claimed: null },
        }) as unknown as PlayerData,
      write: async () => {
        wrote = true;
      },
    };
    let wrote = false;
    await expect(syncProgress(store, "me", local)).resolves.toBeNull();
    expect(wrote).toBe(false);
  });
});
