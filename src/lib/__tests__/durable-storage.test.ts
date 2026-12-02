import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DURABLE_SEQ_KEY,
  installDurableMirror,
  restoreFromDurable,
  type DurableBackend,
  type DurableEntries,
} from "../durable-storage";
import { applyMatch, DEFAULT_PROFILE, loadProfile, saveProfile } from "@/game/profile";
import { markMatchInProgress, settleAbandonedMatch } from "@/game/abandon";

/** SharedPreferences, as `DurableStorePlugin` keeps it: values plus the last sequence number. */
class FakeNative implements DurableBackend {
  seq = 0;
  data: Record<string, string> = {};
  writes = 0;
  fail = false;
  async write(entries: DurableEntries, seq: number) {
    this.writes++;
    if (this.fail) throw new Error("commit failed");
    if (seq < this.seq) return;
    for (const [k, v] of Object.entries(entries)) {
      if (v === null) delete this.data[k];
      else this.data[k] = v;
    }
    this.seq = seq;
  }
  async readAll() {
    return { seq: this.seq, entries: { ...this.data } };
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

let uninstall: (() => void) | null = null;
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  uninstall?.();
  uninstall = null;
});

/** What a hard kill does to the WebView: the writes since its last flush are gone. */
function loseWritesSince(snapshot: Record<string, string>) {
  window.localStorage.clear();
  for (const [k, v] of Object.entries(snapshot)) window.localStorage.setItem(k, v);
}

describe("native mirror of player progress", () => {
  it("mirrors progress writes and ignores other keys", async () => {
    const native = new FakeNative();
    uninstall = installDurableMirror(native);
    saveProfile(applyMatch(DEFAULT_PROFILE, { ...outcome(), won: true }));
    window.localStorage.setItem("sb-session", "token");
    await flush();
    expect(JSON.parse(native.data["cr-profile-v1"]).stats.classic.wins).toBe(1);
    expect(native.data["sb-session"]).toBeUndefined();
    expect(native.seq).toBe(Number(window.localStorage.getItem(DURABLE_SEQ_KEY)));
  });

  it("batches the writes of one handler into one native write", async () => {
    const native = new FakeNative();
    uninstall = installDurableMirror(native);
    window.localStorage.setItem("cr-profile-v1", "{}");
    window.localStorage.setItem("cr-challenges-v1", "{}");
    window.localStorage.setItem("cr_puzzles_v1", "{}");
    await flush();
    expect(native.writes).toBe(1);
    expect(Object.keys(native.data).sort()).toEqual([
      "cr-challenges-v1",
      "cr-profile-v1",
      "cr_puzzles_v1",
    ]);
  });

  it("a kill right after a move: the pending loss is restored and recorded at launch", async () => {
    const native = new FakeNative();
    uninstall = installDurableMirror(native);
    saveProfile(applyMatch(DEFAULT_PROFILE, { ...outcome(), won: true }));
    await flush();
    const flushedToDisk = { ...window.localStorage };
    // The move: the marker is written, mirrored natively, and the app is killed before the
    // WebView commits it.
    markMatchInProgress(outcome());
    await flush();
    uninstall();
    uninstall = null;
    loseWritesSince(flushedToDisk);
    expect(window.localStorage.getItem("cr-active-match-v1")).toBeNull();

    // Next launch.
    expect(await restoreFromDurable(native)).toBe(true);
    expect(settleAbandonedMatch()).not.toBeNull();
    const p = loadProfile();
    expect(p.stats.classic.games).toBe(2);
    expect(p.currentStreak).toBe(0);
  });

  it("a removal is mirrored too, so a finished match is not resurrected as a loss", async () => {
    const native = new FakeNative();
    uninstall = installDurableMirror(native);
    markMatchInProgress(outcome());
    await flush();
    window.localStorage.removeItem("cr-active-match-v1");
    await flush();
    expect(native.data["cr-active-match-v1"]).toBeUndefined();
  });

  it("never restores over newer local data", async () => {
    const native = new FakeNative();
    uninstall = installDurableMirror(native);
    window.localStorage.setItem("cr-settings-v1", '{"v":1}');
    await flush();
    native.fail = true; // native falls behind
    window.localStorage.setItem("cr-settings-v1", '{"v":2}');
    await flush();
    expect(await restoreFromDurable(native)).toBe(false);
    expect(window.localStorage.getItem("cr-settings-v1")).toBe('{"v":2}');
  });

  it("an existing install with an empty native store keeps its data", async () => {
    window.localStorage.setItem("cr-profile-v1", '{"xp":500}');
    expect(await restoreFromDurable(new FakeNative())).toBe(false);
    expect(window.localStorage.getItem("cr-profile-v1")).toBe('{"xp":500}');
  });

  it("sends a full snapshot when the app goes to the background", async () => {
    window.localStorage.setItem("cr-profile-v1", '{"xp":7}'); // written before the mirror existed
    const native = new FakeNative();
    uninstall = installDurableMirror(native);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await flush();
    expect(native.data["cr-profile-v1"]).toBe('{"xp":7}');
  });

  it("a broken native store never breaks a save or the launch", async () => {
    const native = new FakeNative();
    native.fail = true;
    uninstall = installDurableMirror(native);
    expect(() => window.localStorage.setItem("cr-profile-v1", "{}")).not.toThrow();
    await flush();
    const throwing: DurableBackend = {
      write: async () => {},
      readAll: async () => {
        throw new Error("no plugin");
      },
    };
    await expect(restoreFromDurable(throwing)).resolves.toBe(false);
  });
});

function outcome() {
  return {
    mode: "classic" as const,
    won: false,
    players: 2,
    turns: 6,
    eliminations: 0,
    cellsCaptured: 1,
    explosions: 0,
    largestChain: 0,
    abilitiesUsed: 0,
    energyEarned: 0,
    energySpent: 0,
    abilityCounts: {},
    orbsPlaced: 2,
    portalTransfers: 0,
    amplifierExplosions: 0,
    powerTilesCaptured: 0,
  };
}
