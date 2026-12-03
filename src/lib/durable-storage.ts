/**
 * A native copy of player progress that survives the app being killed right after a move.
 *
 * The Android WebView writes `localStorage` to disk lazily. On a device, a force-stop within about
 * half a second of a write lost it: the last move's pending-loss marker, or a settings change, was
 * simply not there on the next launch. There is no JavaScript API to make the WebView flush. So on
 * Android every write to a progress key is also sent to native storage (`DurableStorePlugin`,
 * SharedPreferences committed to disk straight away), and the whole set is sent again whenever the
 * app goes to the background.
 *
 * `localStorage` stays the source of truth. Each mirrored write bumps a sequence number stored
 * beside the data in `localStorage` and in native storage. The WebView commits a storage area's
 * changes together, so a lost write loses its sequence bump too, and at launch the native side
 * shows a higher number. Only then is it copied back, before anything reads storage.
 */

/** The keys worth protecting. The crash log and the sync session token are deliberately absent. */
export const DURABLE_KEYS = [
  "cr-profile-v1",
  "cr-settings-v1",
  "cr-challenges-v1",
  "cr_puzzles_v1",
  "cr-active-match-v1",
] as const;

export const DURABLE_SEQ_KEY = "cr-durable-seq-v1";

/** `null` means "removed". */
export type DurableEntries = Record<string, string | null>;

export interface DurableBackend {
  write(entries: DurableEntries, seq: number): Promise<void>;
  readAll(): Promise<{ seq: number; entries: DurableEntries }>;
}

const tracked = new Set<string>(DURABLE_KEYS);

function readSeq(storage: Storage): number {
  const n = Number(storage.getItem(DURABLE_SEQ_KEY));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * Copies the native set back into `localStorage` when the native side is ahead, i.e. when the
 * WebView lost writes the native store kept. Returns true when it restored anything. Never
 * throws: a failure leaves `localStorage` as it was, which is what the app did before.
 */
export async function restoreFromDurable(
  backend: DurableBackend,
  storage: Storage = window.localStorage,
): Promise<boolean> {
  try {
    const native = await backend.readAll();
    const nativeSeq = Number.isFinite(native?.seq) ? Math.floor(native.seq) : 0;
    if (nativeSeq <= readSeq(storage)) return false;
    for (const key of DURABLE_KEYS) {
      if (!(key in (native.entries ?? {}))) continue;
      const value = native.entries[key];
      if (typeof value === "string") storage.setItem(key, value);
      else if (value === null) storage.removeItem(key);
    }
    storage.setItem(DURABLE_SEQ_KEY, String(nativeSeq));
    return true;
  } catch {
    return false;
  }
}

/**
 * Mirrors every write to a progress key into `backend`, and sends a full snapshot when the page
 * is hidden. Patches `Storage.prototype` because the game's modules write `localStorage`
 * directly, and assigning to `localStorage.setItem` would store an item called "setItem".
 * Returns a function that undoes the patch (used by tests).
 */
export function installDurableMirror(
  backend: DurableBackend,
  storage: Storage = window.localStorage,
): () => void {
  const proto = Object.getPrototypeOf(storage) as Storage;
  const originalSet = proto.setItem;
  const originalRemove = proto.removeItem;
  let pending: DurableEntries = {};
  let scheduled = false;

  const flush = () => {
    scheduled = false;
    const entries = pending;
    pending = {};
    // Best effort: a failed native write leaves the native copy behind, never ahead.
    backend.write(entries, readSeq(storage)).catch(() => {});
  };

  const record = (key: string, value: string | null) => {
    originalSet.call(storage, DURABLE_SEQ_KEY, String(readSeq(storage) + 1));
    pending[key] = value;
    if (!scheduled) {
      scheduled = true;
      // Several keys written in one handler (a finished match writes three) go as one batch.
      queueMicrotask(flush);
    }
  };

  proto.setItem = function (this: Storage, key: string, value: string) {
    originalSet.call(this, key, value);
    if (this === storage && tracked.has(key)) record(key, String(value));
  };
  proto.removeItem = function (this: Storage, key: string) {
    originalRemove.call(this, key);
    if (this === storage && tracked.has(key)) record(key, null);
  };

  const snapshot = () => {
    if (document.visibilityState !== "hidden") return;
    const entries: DurableEntries = {};
    for (const key of DURABLE_KEYS) entries[key] = storage.getItem(key);
    backend.write(entries, readSeq(storage)).catch(() => {});
  };
  document.addEventListener("visibilitychange", snapshot);

  return () => {
    proto.setItem = originalSet;
    proto.removeItem = originalRemove;
    document.removeEventListener("visibilitychange", snapshot);
  };
}
