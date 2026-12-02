import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { VictoryScreen } from "../VictoryScreen";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

function render(defeat?: boolean) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <VictoryScreen
        winner={{ id: 1, name: "CPU", colorIndex: 1, isAI: true }}
        defeat={defeat}
        turns={10}
        durationMs={60_000}
        largestChain={4}
        eliminated={1}
        cellsCaptured={12}
        largestTerritory={20}
        onRematch={() => {}}
        onMenu={() => {}}
      />,
    ),
  );
  return el.textContent ?? "";
}

describe("result headline", () => {
  it("a player beaten by a bot is told it is a defeat, not a victory", () => {
    // Found on a device: losing to the CPU showed "VICTORY · PLAYER 2 WINS".
    const text = render(true);
    expect(text).toContain("DEFEAT");
    expect(text).not.toContain("VICTORY");
  });

  it("a winner is still headlined as a victory", () => {
    expect(render(false)).toContain("VICTORY");
  });
});
