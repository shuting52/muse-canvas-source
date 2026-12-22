// Shared React state for the Muse.ai login status (auto-detected on startup
// and after the in-app login sheet closes), plus the 「粘贴 Cookie / Token
// 绑定」 helper that imports browser credentials and verifies them honestly.
import { useCallback, useEffect, useState } from "react";
import {
  getCachedMuseAuth,
  importMuseCredentials,
  refreshMuseAuth,
  subscribeMuseAuth,
  type MuseAuthStatus,
  type MuseImportResult,
} from "./standalone/museClient";
import { syncPoolWithNativeSession } from "./standalone/museAccountPool";

export function useMuseAuth(): {
  muse: MuseAuthStatus;
  refreshing: boolean;
  refresh: () => void;
  importing: boolean;
  importCredentials: (raw: string) => Promise<MuseImportResult>;
} {
  const [muse, setMuse] = useState<MuseAuthStatus>(() => getCachedMuseAuth());
  const [refreshing, setRefreshing] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    const unsub = subscribeMuseAuth((status) => setMuse(status));
    setRefreshing(true);
    void refreshMuseAuth()
      .then((status) => {
        setMuse(status);
        // v0.9.6: capture the current native session into the account pool
        // (migrates the existing single account on first load too).
        if (status.loggedIn) void syncPoolWithNativeSession().catch(() => undefined);
      })
      .finally(() => setRefreshing(false));
    return unsub;
  }, []);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void refreshMuseAuth()
      .then((status) => {
        setMuse(status);
        if (status.loggedIn) void syncPoolWithNativeSession().catch(() => undefined);
      })
      .finally(() => setRefreshing(false));
  }, []);

  const importCredentials = useCallback(async (raw: string): Promise<MuseImportResult> => {
    setImporting(true);
    try {
      const res = await importMuseCredentials(raw);
      if (res.status) {
        setMuse(res.status);
      } else if (res.ok) {
        const status = await refreshMuseAuth();
        setMuse(status);
        if (status.loggedIn) void syncPoolWithNativeSession().catch(() => undefined);
      }
      return res;
    } finally {
      setImporting(false);
    }
  }, []);

  return { muse, refreshing, refresh, importing, importCredentials };
}
