import { useMemo, useState, useSyncExternalStore } from "react";

const STORAGE_EVENT = "rqlens-storage";

function subscribeStorage(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(STORAGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(STORAGE_EVENT, callback);
  };
}

/** A value kept in localStorage per browser (column widths, pinned columns, split sizes). */
export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const raw = useSyncExternalStore(
    subscribeStorage,
    () => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
  // Used when storage is unavailable (private mode), so changes still apply this session.
  const [local, setLocal] = useState<T | undefined>(undefined);
  const stored = useMemo(() => {
    try {
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  }, [raw, initial]);
  return [
    local ?? stored,
    (v: T) => {
      setLocal(v);
      try {
        localStorage.setItem(key, JSON.stringify(v));
        window.dispatchEvent(new Event(STORAGE_EVENT));
      } catch {}
    },
  ];
}
