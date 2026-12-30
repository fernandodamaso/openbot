import type {
  SaveGameAppResult,
  StudioHistoryResult,
  StudioShareInput,
  StudioShareResult,
} from "@openbot/contracts/game-studio";
import type { ServerSummary } from "@openbot/contracts/ipc";
import type { StudioAppResult } from "@openbot/contracts/studio-apps";
import type {
  StudioExploreCategory,
  StudioExploreHostInput,
  StudioExploreHostResult,
} from "@openbot/contracts/studio-explore";
import { type DesktopAnalyticsProperties, desktopAnalytics } from "../../analytics";

type StudioEvent = DesktopAnalyticsProperties<"game_studio_action">;
type StudioProblem = StudioEvent["problem"];

export async function trackedStudioAction<T>(
  action: StudioEvent["action"],
  serverKind: ServerSummary["kind"] | undefined,
  run: () => Promise<T>,
  problemOf: (value: T) => StudioProblem = () => undefined,
  category?: StudioExploreCategory,
): Promise<T> {
  const analytics = desktopAnalytics.scope();
  const step = { action, server_kind: serverKind ?? ("unknown" as const), ...(category ? { category } : {}) };
  try {
    const value = await run();
    const problem = problemOf(value);
    analytics.track(
      "game_studio_action",
      problem ? { ...step, result: "failed", problem } : { ...step, result: "succeeded" },
    );
    return value;
  } catch (error) {
    analytics.track("game_studio_action", { ...step, result: "failed", problem: "failed" });
    throw error;
  }
}

export function savedAppProblem(result: SaveGameAppResult): StudioProblem {
  if (result.kind === "saved") return undefined;
  return result.kind === "failed" ? result.problem : result.kind;
}

export function copyProblem(result: StudioAppResult): StudioProblem {
  if (result.kind === "copied") return undefined;
  return result.kind === "not-copied" ? result.problem : "failed";
}

export function trackFirstApp(serverKind: ServerSummary["kind"] | undefined, askedAt: number): void {
  desktopAnalytics.scope().track("game_studio_action", {
    action: "first_app",
    server_kind: serverKind ?? "unknown",
    result: "succeeded",
    duration_ms: Math.max(0, Date.now() - askedAt),
  });
}

export function restoreProblem(result: StudioHistoryResult): StudioProblem {
  if (result.kind === "restored") return undefined;
  return result.kind === "busy" || result.kind === "changed" ? result.kind : "failed";
}

function shareProblem(result: StudioShareResult): StudioProblem {
  if (result.kind === "shared" || result.kind === "private") return undefined;
  if (result.kind === "unavailable") return "failed";
  return result.problem === "signIn" ? "sign_in" : result.problem;
}

export function trackedShare(
  input: StudioShareInput,
  serverKind: ServerSummary["kind"] | undefined,
  run: () => Promise<StudioShareResult>,
): Promise<StudioShareResult> {
  if (input.kind === "status") return run();
  return trackedStudioAction(input.kind === "share" ? "share" : "stop_share", serverKind, run, shareProblem);
}

function exploreHostProblem(result: StudioExploreHostResult): StudioProblem {
  if (result.kind === "refused") return result.problem === "signIn" ? "sign_in" : result.problem;
  return result.kind === "unavailable" ? "failed" : undefined;
}

export function trackedExploreHost(
  input: StudioExploreHostInput,
  serverKind: ServerSummary["kind"] | undefined,
  run: () => Promise<StudioExploreHostResult>,
): Promise<StudioExploreHostResult> {
  if (input.kind === "publish")
    return trackedStudioAction("explore_publish", serverKind, run, exploreHostProblem, input.category);
  if (input.kind === "unpublish") return trackedStudioAction("explore_unpublish", serverKind, run, exploreHostProblem);
  return run();
}

export function trackExploreView(
  action: "explore_open" | "explore_play",
  serverKind: ServerSummary["kind"] | undefined,
  category?: StudioExploreCategory,
): void {
  desktopAnalytics.scope().track("game_studio_action", {
    action,
    server_kind: serverKind ?? "unknown",
    result: "succeeded",
    ...(category ? { category } : {}),
  });
}
