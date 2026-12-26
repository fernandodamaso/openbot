import { z } from "zod";

const serverOrderSchema = z.array(z.string().trim().min(1));

function serverOrderKey(accountId: string): string {
  return `openbot.web.server-order:${accountId}`;
}

export function readWebServerOrder(accountId: string): string[] {
  try {
    const parsed = serverOrderSchema.safeParse(
      JSON.parse(window.localStorage.getItem(serverOrderKey(accountId)) ?? "[]"),
    );
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export function writeWebServerOrder(accountId: string, hostIds: readonly string[]): void {
  try {
    window.localStorage.setItem(serverOrderKey(accountId), JSON.stringify(hostIds));
  } catch {}
}

export function orderWebHosts<T extends { hostId: string }>(hosts: readonly T[], order: readonly string[]): T[] {
  const position = new Map(order.map((id, index) => [id, index]));
  return hosts
    .map((host, index) => ({ host, rank: position.get(host.hostId) ?? order.length + index }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ host }) => host);
}
