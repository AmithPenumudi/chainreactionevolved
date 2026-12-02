import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

// Regression: the Android build mounts with createRoot into <div id="root">. Rendering the SSR
// shell (<html>/<body>) there made React adopt <body> as a fiber inside a root whose container
// is in that body, and the first document-level `selectionchange` (Match Setup's name inputs)
// sent React's event dispatch round body -> root -> body forever. Quick Play froze on every
// cold start. A jsdom render cannot show the hang (it would block the worker, not fail), so
// these pin both halves of the fix instead; `npm run test:android` covers the device.
const shellOf = (route: { options: object }) =>
  (route.options as { shellComponent?: unknown }).shellComponent;

describe("root shell", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("is not rendered in the client-only (Capacitor) build", async () => {
    vi.stubGlobal("__CLIENT_ONLY_BUILD__", true);
    const { CLIENT_ONLY_BUILD } = await import("@/lib/build-target");
    const { Route } = await import("@/routes/__root");
    expect(CLIENT_ONLY_BUILD).toBe(true);
    expect(shellOf(Route)).toBeUndefined();
  });

  it("is still rendered by the SSR build, which hydrates the whole document", async () => {
    const { CLIENT_ONLY_BUILD } = await import("@/lib/build-target");
    const { Route } = await import("@/routes/__root");
    expect(CLIENT_ONLY_BUILD).toBe(false);
    expect(shellOf(Route)).toBeTypeOf("function");
  });

  it("is switched off by the Capacitor Vite config", () => {
    const cfg = readFileSync(`${process.cwd()}/vite.capacitor.config.ts`, "utf8");
    expect(cfg).toMatch(/__CLIENT_ONLY_BUILD__:\s*"true"/);
  });
});
