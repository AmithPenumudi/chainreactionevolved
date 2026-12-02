import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  installDurableMirror,
  restoreFromDurable,
  type DurableBackend,
  type DurableEntries,
} from "@/lib/durable-storage";

/** `DurableStorePlugin.java`: SharedPreferences, committed to disk on every write. */
interface DurableStorePlugin {
  write(options: { entries: DurableEntries; seq: number }): Promise<void>;
  readAll(): Promise<{ seq: number; entries: DurableEntries }>;
}

const DurableStore = registerPlugin<DurableStorePlugin>("DurableStore");

const backend: DurableBackend = {
  write: (entries, seq) => DurableStore.write({ entries, seq }),
  readAll: () => DurableStore.readAll(),
};

/** The longest launch may wait on native storage before the app renders regardless. */
const RESTORE_BUDGET_MS = 400;

/**
 * Restores anything the WebView lost, then mirrors progress writes to native storage. Runs before
 * the first render so no provider reads storage first. A no-op outside the Android app (web
 * preview, an older APK without the plugin), and it can never block the launch for long.
 */
export async function setUpDurableStorage(): Promise<void> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("DurableStore")) return;
  await Promise.race([
    restoreFromDurable(backend),
    new Promise((resolve) => setTimeout(resolve, RESTORE_BUDGET_MS)),
  ]);
  installDurableMirror(backend);
}
