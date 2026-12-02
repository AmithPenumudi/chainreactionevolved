import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChallengeContext,
  ChallengeState,
  applyOutcome,
  CHALLENGES_STORAGE_KEY,
  challengeById,
  freshState,
  isComplete,
  loadChallenges,
  rollPeriods,
  saveChallenges,
} from "@/game/challenges";
import type { MatchOutcome } from "@/game/profile";
import { SYNC_APPLIED_EVENT } from "@/game/sync/sync";
import { settleAbandonedMatch } from "@/game/abandon";
import { useProfile } from "@/game/profile";

export function ChallengeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ChallengeState>(() => freshState(0));
  // The state every write builds on, updated synchronously. `claim` has to know *now* whether it
  // granted anything, and a `setState` updater cannot tell it: React only runs an updater eagerly
  // when the component has no other update pending, and otherwise defers it to the next render.
  // Reading a value the updater set therefore returned 0 on every claim after the first — the
  // challenge was marked claimed and the XP never arrived. A ref also makes a double tap safe: the
  // second tap sees the first claim even before React has re-rendered.
  const current = useRef(state);
  const { addXp } = useProfile();

  // Load after mount so SSR markup and first client render match, and again whenever a cloud
  // sync has merged a newer copy into storage, or another tab of the web build has written it.
  useEffect(() => {
    const load = () => {
      current.current = loadChallenges();
      setState(current.current);
    };
    settleAbandonedMatch(); // see ProfileProvider: whichever provider loads first records it
    load();
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === CHALLENGES_STORAGE_KEY) load();
    };
    window.addEventListener(SYNC_APPLIED_EVENT, load);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SYNC_APPLIED_EVENT, load);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const commit = useCallback((fn: (s: ChallengeState) => ChallengeState) => {
    const next = fn(current.current);
    current.current = next;
    saveChallenges(next);
    setState(next);
    return next;
  }, []);

  const recordOutcome = useCallback(
    (o: MatchOutcome) => commit((s) => applyOutcome(s, o)),
    [commit],
  );

  const claim = useCallback(
    (id: string) => {
      const def = challengeById(id);
      if (!def) return 0;
      let granted = 0;
      commit((s) => {
        const rolled = rollPeriods(s);
        if (rolled.claimed[id] || !isComplete(rolled, def)) return rolled;
        granted = def.xp;
        return {
          ...rolled,
          claimed: { ...rolled.claimed, [id]: true },
          xpClaimed: rolled.xpClaimed + def.xp,
        };
      });
      if (granted > 0) addXp(granted);
      return granted;
    },
    [commit, addXp],
  );

  const resetChallenges = useCallback(() => {
    commit(() => freshState());
  }, [commit]);

  const value = useMemo(
    () => ({ state, recordOutcome, claim, resetChallenges }),
    [state, recordOutcome, claim, resetChallenges],
  );

  return <ChallengeContext.Provider value={value}>{children}</ChallengeContext.Provider>;
}
