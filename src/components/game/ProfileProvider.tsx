import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { SYNC_APPLIED_EVENT } from "@/game/sync/sync";
import { settleAbandonedMatch } from "@/game/abandon";
import {
  DEFAULT_PROFILE,
  MatchOutcome,
  PlayerProfile,
  PROFILE_STORAGE_KEY,
  ProfileContext,
  applyMatch,
  cleanUsername,
  loadProfile,
  saveProfile,
} from "@/game/profile";

export function ProfileProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<PlayerProfile>(DEFAULT_PROFILE);

  // Load after mount so SSR markup and first client render match, and again whenever a cloud
  // sync has merged a newer copy into storage. The `storage` event covers a second tab of the web
  // build: without it each tab kept its own copy in memory and the next match finished in either
  // one overwrote everything the other had recorded.
  useEffect(() => {
    const load = () => setProfile(loadProfile());
    // A match against bots left unfinished last time (app killed mid-game) is a loss; fold it in
    // before the first read. Safe to call from both providers: it records once.
    settleAbandonedMatch();
    load();
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === PROFILE_STORAGE_KEY) load();
    };
    window.addEventListener(SYNC_APPLIED_EVENT, load);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SYNC_APPLIED_EVENT, load);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const commit = useCallback((fn: (p: PlayerProfile) => PlayerProfile) => {
    setProfile((p) => {
      const next = fn(p);
      saveProfile(next);
      return next;
    });
  }, []);

  const setUsername = useCallback(
    (name: string) =>
      commit((p) => ({ ...p, username: cleanUsername(name) || p.username, updatedAt: Date.now() })),
    [commit],
  );
  const setAvatar = useCallback(
    (id: string) => commit((p) => ({ ...p, avatarId: id, updatedAt: Date.now() })),
    [commit],
  );
  const recordMatch = useCallback((o: MatchOutcome) => commit((p) => applyMatch(p, o)), [commit]);
  const addXp = useCallback(
    (amount: number) => commit((p) => (amount > 0 ? { ...p, xp: p.xp + Math.floor(amount) } : p)),
    [commit],
  );
  const resetProfile = useCallback(() => {
    setProfile(DEFAULT_PROFILE);
    saveProfile(DEFAULT_PROFILE);
  }, []);

  const value = useMemo(
    () => ({ profile, setUsername, setAvatar, recordMatch, addXp, resetProfile }),
    [profile, setUsername, setAvatar, recordMatch, addXp, resetProfile],
  );

  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}
