// Shared React state for the Muse.ai login status (auto-detected on startup
// and after the in-app login sheet closes).
import { useCallback, useEffect, useState } from "react";
import {
  getCachedMuseAuth,
  refreshMuseAuth,
  subscribeMuseAuth,
  type MuseAuthStatus,
} from "./standalone/museClient";

export function useMuseAuth(): {
  muse: MuseAuthStatus;
  refreshing: boolean;
  refresh: () => void;
} {
  const [muse, setMuse] = useState<MuseAuthStatus>(() => getCachedMuseAuth());
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const unsub = subscribeMuseAuth((status) => setMuse(status));
    setRefreshing(true);
    void refreshMuseAuth()
      .then((status) => setMuse(status))
      .finally(() => setRefreshing(false));
    return unsub;
  }, []);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void refreshMuseAuth()
      .then((status) => setMuse(status))
      .finally(() => setRefreshing(false));
  }, []);

  return { muse, refreshing, refresh };
}
