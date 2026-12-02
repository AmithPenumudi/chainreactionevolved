/** Set to true by vite.capacitor.config.ts; absent from the SSR (Cloudflare) build. */
declare const __CLIENT_ONLY_BUILD__: boolean | undefined;

/**
 * True in the Android (Capacitor) bundle, which has no server-rendered document: React mounts
 * with createRoot into <div id="root">, so nothing may render <html> or <body>.
 */
export const CLIENT_ONLY_BUILD: boolean =
  typeof __CLIENT_ONLY_BUILD__ !== "undefined" && __CLIENT_ONLY_BUILD__ === true;
