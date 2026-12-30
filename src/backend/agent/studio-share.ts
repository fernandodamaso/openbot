import type { StudioShareInput, StudioShareResult } from "@openbot/contracts/game-studio";
import type { AgentSummary } from "@openbot/contracts/ipc";
import type { LiveOwnerData } from "@openbot/contracts/live-apps";
import type { StudioCopyProblem } from "@openbot/contracts/studio-apps";
import type { StudioExploreHostInput, StudioExploreHostResult } from "@openbot/contracts/studio-explore";
import type { Effect } from "effect";

export type StudioCopyResult = { kind: "copied"; name: string } | { kind: "not-copied"; problem: StudioCopyProblem };

export interface StudioShareHost {
  request(input: StudioShareInput, agent: AgentSummary): Effect.Effect<StudioShareResult, { readonly cause: unknown }>;
  explore(
    input: StudioExploreHostInput,
    agent: AgentSummary,
  ): Effect.Effect<StudioExploreHostResult, { readonly cause: unknown }>;
  removeAgent(agentId: string): Effect.Effect<void, { readonly cause: unknown }>;
  allowsRemix(agentId: string): boolean;
  allowRemix(agentId: string, allow: boolean): Effect.Effect<void, { readonly cause: unknown }>;
  isCopied(agentId: string): boolean;
  markCopied(agentId: string): Effect.Effect<void, { readonly cause: unknown }>;
  copy(url: string, agent: AgentSummary, host: { godot: boolean }): Effect.Effect<StudioCopyResult>;
  collectAnswers(agentId: string): Effect.Effect<boolean>;
  liveData(agentId: string): Effect.Effect<LiveOwnerData | null, { readonly cause: unknown }>;
  resetLiveData(
    agentId: string,
    what: "shared" | "scores",
    key?: string,
  ): Effect.Effect<boolean, { readonly cause: unknown }>;
}
