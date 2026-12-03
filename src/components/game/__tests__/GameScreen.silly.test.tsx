import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { GameScreen } from "../GameScreen";
import { SettingsProvider } from "../SettingsProvider";
import { ProfileProvider } from "../ProfileProvider";
import { ChallengeProvider } from "../ChallengeProvider";
import type { MatchConfig } from "../SetupScreen";
import { DEFAULT_RULES, type PlayerConfig } from "@/game/engine";
import { runBackGuard } from "@/lib/back-guard";

/*
 * The things an impatient or careless player does to a match: hammering a cell, tapping on the
 * bot's turn, tapping a cell that is not theirs, and leaving in the middle of an explosion.
 * None of them may cost a move, grant a move, corrupt the board or record a match.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const human = (id: number): PlayerConfig => ({
  id,
  name: `Human ${id + 1}`,
  colorIndex: id,
  isAI: false,
});
const bot = (id: number): PlayerConfig => ({
  id,
  name: `Bot ${id + 1}`,
  colorIndex: id,
  isAI: true,
  difficulty: "easy",
});

let host: HTMLDivElement;
let root: Root;
const errors: unknown[] = [];

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(
    "cr-settings-v1",
    JSON.stringify({ reducedMotion: true, chainSpeed: "fast", soundEffects: false }),
  );
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.42);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  errors.length = 0;
  vi.spyOn(console, "error").mockImplementation((...a) => {
    errors.push(a);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function expectNoErrors() {
  const text = errors
    .map((e) => (e as unknown[]).map((x) => String(x).slice(0, 600)).join(" | "))
    .join("\n---\n");
  expect(text).toBe("");
}

function cfg(players: PlayerConfig[], rows = 6, cols = 9): MatchConfig {
  return {
    players,
    rows,
    cols,
    mode: "classic",
    rules: DEFAULT_RULES.classic,
    modeKind: "classic",
  };
}

async function mount(c: MatchConfig, onExit: () => void = () => {}) {
  await act(async () => {
    root.render(
      <SettingsProvider>
        <ProfileProvider>
          <ChallengeProvider>
            <GameScreen config={c} onExit={onExit} onRematch={() => {}} />
          </ChallengeProvider>
        </ProfileProvider>
      </SettingsProvider>,
    );
  });
}

async function advance(ms: number) {
  for (let t = 0; t < ms; t += 100) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
  }
}

const cell = (r: number, c: number) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label^="Row ${r + 1}, column ${c + 1},"]`)!;
const label = (r: number, c: number) => cell(r, c).getAttribute("aria-label") ?? "";
const occupied = () =>
  [...host.querySelectorAll("button[aria-label^='Row ']")].filter(
    (b) => !/empty|wall|dead/.test(b.getAttribute("aria-label") ?? ""),
  ).length;
const turnNo = () => Number(host.textContent?.match(/TURN\s*(\d+)/)?.[1]);
const savedProfile = () => JSON.parse(window.localStorage.getItem("cr-profile-v1") ?? "null");

describe("silly players — taps", () => {
  it("hammering one cell before the screen can re-render places exactly one orb", async () => {
    await mount(cfg([human(0), human(1)]));
    // All in one act(): React cannot re-render between them, so every tap sees the same stale
    // "it is your turn" closure. This is the worst case of a double tap.
    await act(async () => {
      for (let i = 0; i < 5; i++) cell(2, 2).click();
    });
    await advance(1500);
    expect(occupied()).toBe(1);
    expect(label(2, 2)).toMatch(/, 1 of \d orbs/);
    // The turn advanced once, not once per tap. (It used to advance five times here while the
    // board showed a single orb.)
    expect(turnNo()).toBe(2);
    expectNoErrors();
  });

  it("hammering different cells in one frame still makes only one move", async () => {
    await mount(cfg([human(0), human(1)]));
    await act(async () => {
      cell(0, 0).click();
      cell(3, 3).click();
      cell(5, 8).click();
    });
    await advance(1500);
    expect(occupied()).toBe(1);
    expect(turnNo()).toBe(2);
    expectNoErrors();
  });

  it("tapping an opponent's cell does nothing", async () => {
    await mount(cfg([human(0), human(1)]));
    await act(async () => cell(1, 1).click());
    await advance(800);
    expect(occupied()).toBe(1);
    // Player two taps player one's cell: refused, still player two's move.
    await act(async () => cell(1, 1).click());
    await advance(800);
    expect(label(1, 1)).toMatch(/, 1 of \d orbs/);
    expect(occupied()).toBe(1);
    expectNoErrors();
  });

  it("tapping while the bot is thinking never moves for the human", async () => {
    await mount(cfg([bot(0), human(1)]));
    // Bot 1 is on turn first. Tap everything before it has moved.
    await act(async () => {
      for (let r = 0; r < 6; r++) for (let c = 0; c < 9; c++) cell(r, c).click();
    });
    await advance(2000);
    // Only the bot's orb is on the board.
    expect(occupied()).toBe(1);
    expectNoErrors();
  });
});

describe("silly players — leaving mid-move", () => {
  it("unmounting during an explosion is clean and records no match", async () => {
    await mount(cfg([human(0), human(1)], 2, 2));
    // On a 2x2 every cell is a corner (critical mass 2), so the second orb in a cell explodes.
    await act(async () => cell(0, 0).click());
    await advance(1000);
    await act(async () => cell(1, 1).click());
    await advance(1000);
    await act(async () => cell(0, 0).click()); // explodes
    // Leave immediately, while the cascade is still animating.
    await act(async () => root.unmount());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(savedProfile()).toBeNull();
    expectNoErrors();
    root = createRoot(host); // afterEach unmounts again
  });
});

describe("leaving a match against bots counts as a loss", () => {
  const vsBot = () => cfg([human(0), bot(1)], 3, 3);
  const games = () => savedProfile()?.stats.classic.games ?? 0;
  const losses = () => games() - (savedProfile()?.stats.classic.wins ?? 0);
  /** One human move: tap every cell; the first legal one is played and the rest are refused. */
  async function humanTurn() {
    await act(async () => {
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cell(r, c).click();
    });
    await advance(3000);
  }

  it("opening a match and leaving before moving costs nothing", async () => {
    await mount(vsBot());
    await advance(500);
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(games()).toBe(0);
    expectNoErrors();
  });

  it("leaving after a move records one loss", async () => {
    await mount(vsBot());
    await humanTurn();
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(games()).toBe(1);
    expect(losses()).toBe(1);
    expect(savedProfile().currentStreak).toBe(0);
    expect(window.localStorage.getItem("cr-active-match-v1")).toBeNull();
    expectNoErrors();
  });

  it("killing the app mid-match records the loss on the next launch", async () => {
    await mount(vsBot());
    await humanTurn();
    // What storage holds at the instant the app is killed: no unmount handler ever runs.
    const snapshot = { ...window.localStorage };
    expect(snapshot["cr-active-match-v1"]).toBeTruthy();
    await act(async () => root.unmount());
    window.localStorage.clear();
    for (const [k, v] of Object.entries(snapshot)) window.localStorage.setItem(k, v as string);
    expect(games()).toBe(0);
    // Next launch.
    root = createRoot(host);
    await act(async () => {
      root.render(
        <SettingsProvider>
          <ProfileProvider>
            <ChallengeProvider>
              <div />
            </ChallengeProvider>
          </ProfileProvider>
        </SettingsProvider>,
      );
    });
    expect(games()).toBe(1);
    expect(losses()).toBe(1);
    expect(window.localStorage.getItem("cr-active-match-v1")).toBeNull();
  });

  it("undoing every move makes leaving free again", async () => {
    await mount(vsBot());
    await humanTurn();
    const undo = [...host.querySelectorAll("button")].find((b) => /UNDO/.test(b.textContent ?? ""));
    await act(async () => undo!.click());
    await advance(500);
    expect(window.localStorage.getItem("cr-active-match-v1")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(games()).toBe(0);
  });

  it("a match played to a result is recorded once, not again on leaving", async () => {
    await mount(vsBot());
    for (let i = 0; i < 40 && !/VICTORY|WINS|DRAW/.test(host.textContent ?? ""); i++) {
      await humanTurn();
    }
    expect(host.textContent).toMatch(/VICTORY|WINS|DRAW/);
    expect(games()).toBe(1);
    expect(window.localStorage.getItem("cr-active-match-v1")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(games()).toBe(1);
    expectNoErrors();
  }, 60_000);

  it("a Classic match earns no energy: there is no meter to fill", async () => {
    // Found on a device: Classic games tallied 11,493 energy and completed the 10,000-energy
    // Abilities mastery without one ability ever being cast.
    await mount(vsBot());
    for (let i = 0; i < 40 && !/VICTORY|DEFEAT|DRAW/.test(host.textContent ?? ""); i++) {
      await humanTurn();
    }
    expect(games()).toBe(1);
    expect(savedProfile().stats.classic.energyEarned).toBe(0);
  }, 60_000);

  it("pass-and-play is never charged", async () => {
    await mount(cfg([human(0), human(1)]));
    await act(async () => cell(0, 0).click());
    await advance(1000);
    expect(window.localStorage.getItem("cr-active-match-v1")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(games()).toBe(0);
  });
});

describe("Back and Menu never cost a match by accident", () => {
  const vsBot = () => cfg([human(0), bot(1)], 3, 3);
  const btn = (text: RegExp) =>
    [...host.querySelectorAll("button")].find((b) => text.test(b.textContent ?? "")) as
      HTMLButtonElement | undefined;
  const prompt = () => host.textContent?.includes("LEAVE MATCH?") ?? false;
  const games = () =>
    JSON.parse(window.localStorage.getItem("cr-profile-v1") ?? "null")?.stats.classic.games ?? 0;
  async function humanTurn() {
    await act(async () => {
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cell(r, c).click();
    });
    await advance(3000);
  }
  /** What the hardware Back key does: `Screens` asks the guard on popstate. */
  async function pressBack() {
    let consumed = false;
    await act(async () => {
      consumed = runBackGuard();
    });
    return consumed;
  }

  it("before any move, Menu and Back leave at once with no question", async () => {
    const onExit = vi.fn();
    await mount(vsBot(), onExit);
    expect(await pressBack()).toBe(false);
    await act(async () => btn(/← MENU/)!.click());
    expect(prompt()).toBe(false);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("after a move, Menu asks first; Keep playing stays and records nothing", async () => {
    const onExit = vi.fn();
    await mount(vsBot(), onExit);
    await humanTurn();
    await act(async () => btn(/← MENU/)!.click());
    expect(prompt()).toBe(true);
    expect(onExit).not.toHaveBeenCalled();
    await act(async () => btn(/KEEP PLAYING/)!.click());
    expect(prompt()).toBe(false);
    expect(onExit).not.toHaveBeenCalled();
    expect(games()).toBe(0);
  });

  it("after a move, Back asks first; a second Back dismisses the question", async () => {
    const onExit = vi.fn();
    await mount(vsBot(), onExit);
    await humanTurn();
    expect(await pressBack()).toBe(true);
    expect(prompt()).toBe(true);
    expect(await pressBack()).toBe(true);
    expect(prompt()).toBe(false);
    expect(onExit).not.toHaveBeenCalled();
  });

  it("confirming Leave exits, lets the exit's own popstate through, and records one loss", async () => {
    const onExit = vi.fn();
    await mount(vsBot(), onExit);
    await humanTurn();
    await act(async () => btn(/← MENU/)!.click());
    await act(async () => btn(/^LEAVE$/)!.click());
    expect(onExit).toHaveBeenCalledTimes(1);
    // The navigation that follows arrives as a popstate; the guard must not block it.
    expect(await pressBack()).toBe(false);
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(games()).toBe(1);
  });

  it("Back closes Tile Info instead of leaving the match", async () => {
    const onExit = vi.fn();
    await mount(
      {
        ...cfg([human(0), human(1)], 9, 9),
        modeKind: "arena",
        arenaMapId: "standard",
      },
      onExit,
    );
    await act(async () => btn(/TILE INFO/)!.click());
    expect(host.querySelectorAll("button").length).toBeGreaterThan(0);
    // The panel is the full-screen overlay; the TILE INFO toggle in the header stays either way.
    const open = () => host.querySelector(".fixed.inset-0.z-40") !== null;
    expect(open()).toBe(true);
    expect(await pressBack()).toBe(true);
    expect(open()).toBe(false);
    expect(onExit).not.toHaveBeenCalled();
    // Nothing else to close in pass-and-play: the next Back leaves.
    expect(await pressBack()).toBe(false);
  });

  it("the guard is released when the game screen closes", async () => {
    await mount(vsBot());
    await humanTurn();
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(await pressBack()).toBe(false);
  });
});
