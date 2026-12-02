import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ProfileProvider } from "../ProfileProvider";
import { ChallengeProvider } from "../ChallengeProvider";
import { useProfile, applyMatch, DEFAULT_PROFILE, type MatchOutcome } from "@/game/profile";
import {
  useChallenges,
  MASTERY_CHALLENGES,
  freshState,
  type ChallengeState,
} from "@/game/challenges";

/*
 * The providers are the only code that writes player progress, so they are where "did my XP
 * actually save?" is answered.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let api: {
  claim: (id: string) => number;
  recordMatch: (o: MatchOutcome) => void;
  xp: number;
  games: number;
  challenges: ChallengeState;
};

function Probe() {
  const { claim, state } = useChallenges();
  const { profile, recordMatch } = useProfile();
  api = {
    claim,
    recordMatch,
    xp: profile.xp,
    games: profile.stats.classic.games,
    challenges: state,
  };
  return null;
}

async function mount() {
  await act(async () => {
    root.render(
      <ProfileProvider>
        <ChallengeProvider>
          <Probe />
        </ChallengeProvider>
      </ProfileProvider>,
    );
  });
}

/** Four mastery challenges already at their goal, waiting to be claimed. */
const READY = MASTERY_CHALLENGES.filter((d) => d.accumulate !== "union").slice(0, 4);
function seedClaimable() {
  const s = freshState();
  for (const d of READY) s.progress[d.id] = d.goal;
  window.localStorage.setItem("cr-challenges-v1", JSON.stringify(s));
}

const outcome = (won: boolean): MatchOutcome => ({
  mode: "classic",
  won,
  players: 2,
  turns: 12,
  eliminations: won ? 1 : 0,
  cellsCaptured: 3,
  explosions: 4,
  largestChain: 2,
  abilitiesUsed: 0,
  energyEarned: 0,
  energySpent: 0,
  abilityCounts: {},
  portalTransfers: 0,
  amplifierExplosions: 0,
  powerTilesCaptured: 0,
});

beforeEach(() => {
  window.localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("claiming challenge rewards", () => {
  it("every claim pays its XP, not just the first", async () => {
    // Regression: `claim` read the grant out of a setState updater. React runs an updater eagerly
    // only when nothing else is pending, so every claim after the first returned 0 — the challenge
    // was marked claimed and the XP never arrived. Reproduced in the production build too.
    seedClaimable();
    await mount();
    let expected = 0;
    for (const d of READY) {
      let granted = -1;
      await act(async () => {
        granted = api.claim(d.id);
      });
      expect(granted).toBe(d.xp);
      expected += d.xp;
      expect(api.xp).toBe(expected);
    }
    expect(JSON.parse(window.localStorage.getItem("cr-profile-v1")!).xp).toBe(expected);
  });

  it("a double tap on CLAIM pays once", async () => {
    seedClaimable();
    await mount();
    const d = READY[0];
    const grants: number[] = [];
    await act(async () => {
      // Same frame: the second tap runs before React re-renders.
      grants.push(api.claim(d.id), api.claim(d.id), api.claim(d.id));
    });
    expect(grants).toEqual([d.xp, 0, 0]);
    expect(api.xp).toBe(d.xp);
  });

  it("an unfinished or unknown challenge pays nothing and is not marked claimed", async () => {
    await mount();
    let a = -1;
    let b = -1;
    await act(async () => {
      a = api.claim(READY[0].id);
      b = api.claim("not-a-real-challenge");
    });
    expect([a, b]).toEqual([0, 0]);
    expect(api.challenges.claimed[READY[0].id]).toBeUndefined();
    expect(api.xp).toBe(0);
  });

  it("claims survive a restart", async () => {
    seedClaimable();
    await mount();
    await act(async () => {
      api.claim(READY[0].id);
      api.claim(READY[1].id);
    });
    // "Kill the app": throw the tree away and mount a fresh one over the same storage.
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount();
    expect(api.xp).toBe(READY[0].xp + READY[1].xp);
    expect(api.challenges.claimed[READY[0].id]).toBe(true);
    let again = -1;
    await act(async () => {
      again = api.claim(READY[0].id);
    });
    expect(again).toBe(0);
  });
});

describe("progress survives restarts", () => {
  it("matches recorded in one session are all there after a restart", async () => {
    await mount();
    for (let i = 0; i < 7; i++) {
      await act(async () => api.recordMatch(outcome(i % 3 !== 0)));
    }
    const xp = api.xp;
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount();
    expect(api.games).toBe(7);
    expect(api.xp).toBe(xp);
  });
});

describe("a second tab (web build)", () => {
  /** What the browser fires in *this* tab when another tab writes the key. */
  function otherTabWrites(key: string, value: unknown) {
    const json = JSON.stringify(value);
    window.localStorage.setItem(key, json);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: json }));
  }

  it("picks up a match finished in another tab instead of overwriting it", async () => {
    await mount();
    const elsewhere = applyMatch(applyMatch(DEFAULT_PROFILE, outcome(true)), outcome(true));
    await act(async () => otherTabWrites("cr-profile-v1", elsewhere));
    expect(api.games).toBe(2);
    // This tab now finishes one of its own; the other tab's two must still be there.
    await act(async () => api.recordMatch(outcome(false)));
    expect(JSON.parse(window.localStorage.getItem("cr-profile-v1")!).stats.classic.games).toBe(3);
  });

  it("picks up a claim made in another tab, so it cannot be claimed twice", async () => {
    seedClaimable();
    await mount();
    const d = READY[0];
    const claimedElsewhere = {
      ...api.challenges,
      claimed: { [d.id]: true },
      xpClaimed: d.xp,
    };
    await act(async () => otherTabWrites("cr-challenges-v1", claimedElsewhere));
    let granted = -1;
    await act(async () => {
      granted = api.claim(d.id);
    });
    expect(granted).toBe(0);
  });

  it("ignores writes to unrelated keys", async () => {
    await mount();
    await act(async () => api.recordMatch(outcome(true)));
    await act(async () => otherTabWrites("something-else", { xp: 999 }));
    expect(api.games).toBe(1);
  });
});
