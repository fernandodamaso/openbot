import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { supportLog } from "@/features/support/model/support-log";
import { createConnectionOwners } from "./connection-owners";

const owners = createConnectionOwners();

export function useConnectionOwner(): { ownsConnections: boolean; claimConnections: () => void } {
  const [copy] = useState(() => Symbol());
  const ownsConnections = useSyncExternalStore(owners.subscribe, () => owners.owns(copy));
  useLayoutEffect(() => owners.open(copy), [copy]);
  useEffect(() => {
    if (ownsConnections) return;
    supportLog.add("info", "connection", "Paused: another copy of the app screens uses the connections");
    return () => supportLog.add("info", "connection", "No longer paused by another copy of the app screens");
  }, [ownsConnections]);
  const claimConnections = useCallback(() => owners.claim(copy), [copy]);
  return { ownsConnections, claimConnections };
}

export const OwnsConnectionsContext = createContext(true);

export function useOwnsConnections(): boolean {
  return useContext(OwnsConnectionsContext);
}
