import type { TeamRole } from "@openbot/contracts/ipc";
import { isDynamicRecord, isNumber } from "@openbot/contracts/runtime-values";
import { currentText } from "@openbot/ui/text";
import { createEffect } from "solid-js";

const STORAGE_KEY = "openbot:server-last-online";
const HEARTBEAT_MS = 60_000;

interface ListedServer {
  id: string;
  online: boolean;
}

function readTimes(): Record<string, number> {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!isDynamicRecord(saved)) return {};
    return Object.fromEntries(Object.entries(saved).flatMap(([id, at]) => (isNumber(at) && at > 0 ? [[id, at]] : [])));
  } catch {
    return {};
  }
}

function saveTimes(servers: readonly ListedServer[]): void {
  const saved = readTimes();
  const now = Date.now();
  const times = Object.fromEntries(
    servers.flatMap(({ id, online }) => {
      const at = online ? now : saved[id];
      return at === undefined ? [] : [[id, at]];
    }),
  );
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(times));
  } catch {}
}

export function offlineNextStep(role: TeamRole | null | undefined): string {
  const { t } = currentText();
  return role === "owner"
    ? t("server.connection.offlineOwnerStep", {
        setting: t("settings.keepAwake.title"),
        publish: t("server.settings.publish"),
      })
    : t("server.connection.offlineMemberStep");
}

export function serverLastOnline(serverId: string): number | null {
  return readTimes()[serverId] ?? null;
}

export function clearServerLastOnline(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

export function trackServerLastOnline(listed: () => ListedServer[] | null): void {
  createEffect(listed, (servers) => {
    if (!servers) return;
    saveTimes(servers);
    if (!servers.some((server) => server.online)) return;
    const heartbeat = setInterval(() => saveTimes(servers), HEARTBEAT_MS);
    return () => clearInterval(heartbeat);
  });
}
