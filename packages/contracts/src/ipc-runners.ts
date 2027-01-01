import type { RunnerProviderId } from "./team-protocol/runner-v1";

export const HOME_COMPUTER = "home";

export const RUNNER_CONNECTIONS = ["ssh", "direct", "relay"] as const;
export type RunnerConnection = (typeof RUNNER_CONNECTIONS)[number];

export type RunnerSummary = {
  id: string;
  name: string;
  added: boolean;
  connection: RunnerConnection | null;
  online: boolean;
  supported: boolean;
  enabled: boolean;
  providers: RunnerProviderId[];
};

export const RUNNER_ICONS = [
  "laptop",
  "desktop",
  "server",
  "chip",
  "drive",
  "network",
  "cloud",
  "globe",
  "terminal",
  "building",
  "briefcase",
  "store",
  "gamepad",
  "lab",
  "brain",
  "bot",
  "flame",
  "star",
  "crown",
  "moon",
] as const;
export type RunnerIconName = (typeof RUNNER_ICONS)[number];
export type RunnerPicture = `data:image/${string}`;

export type SaveRunnerLookInput = {
  id: string;
  name: string | null;
  icon: RunnerIconName | RunnerPicture | null;
};

export type RunnerLook = SaveRunnerLookInput & { originalName: string };

export const RUNNER_NAME_CHARACTERS = 60;
export const RUNNER_PICTURE_CHARACTERS = 32_768;

export type RunnerChat = {
  agentId: string;
  taskId: string | null;
};

export type ChatRunner = {
  agentRunnerId: string | null;
  runnerId: string | null;
  runnerName: string | null;
  homeName: string;
  sync: { done: number; total: number } | null;
  problem: string | null;
};

export type ChooseRunnerInput = RunnerChat & {
  runnerId: string | null;
};

export interface RunnerSshRoute {
  serverId: string;
  address: string;
  connected: boolean;
  problem: string | null;
  refused: boolean;
}

export interface RunnerSshHost {
  name: string;
  detail: string | null;
}

export interface AddRunnerSshInput {
  address: string;
  install: boolean;
  trust: string | null;
}

export interface RunnerUnknownHost {
  fingerprint: string;
  changed: boolean;
}

export type RunnerSshAdded =
  | { state: "added"; serverId: string }
  | { state: "notInstalled" | "signedOut" }
  | ({ state: "unknownHost" } & RunnerUnknownHost);

export const RUNNER_SSH_STAGES = ["checking", "installing", "waiting", "connecting"] as const;
export type RunnerSshStage = (typeof RUNNER_SSH_STAGES)[number];

export interface RunnerSshProgress {
  stage: RunnerSshStage;
  detail: string | null;
}
