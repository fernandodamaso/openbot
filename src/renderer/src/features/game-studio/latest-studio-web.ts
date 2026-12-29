import { browserGamePage, type StudioHistoryInput, type StudioHistoryResult } from "@openbot/contracts/game-studio";

export type LatestStudioWeb = { kind: "web"; html: string } | { kind: "empty" } | { kind: "failed" };

export async function latestStudioWeb(
  agentId: string,
  history: (input: StudioHistoryInput) => Promise<StudioHistoryResult>,
): Promise<LatestStudioWeb> {
  const versions = await history({ kind: "list", agentId });
  if (versions.kind === "unavailable") return { kind: "failed" };
  if (versions.kind !== "versions" || !versions.items[0]) return { kind: "empty" };
  const result = await history({ kind: "preview", agentId, version: versions.items[0].id });
  if (result.kind === "unavailable") return { kind: "failed" };
  return result.kind === "web" ? { kind: "web", html: browserGamePage(result.html) } : { kind: "empty" };
}
