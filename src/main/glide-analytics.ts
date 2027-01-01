import type { GlideInput } from "@openbot/contracts/ipc";
import type { CauseCode } from "@openbot/telemetry";

export const GLIDE_ENTRY_POINTS = ["shortcut", "hold", "menu", "tray", "in_app"] as const;
export type GlideEntryPoint = (typeof GLIDE_ENTRY_POINTS)[number];

export const GLIDE_CLOSE_REASONS = [
  "user",
  "shortcut",
  "display_changed",
  "config_changed",
  "app_quit",
  "error",
] as const;
export type GlideCloseReason = (typeof GLIDE_CLOSE_REASONS)[number];

export const GLIDE_SESSION_ACTIONS = ["opened", "closed", "screen_consent", "failed"] as const;

export const GLIDE_SCREEN_CONSENT_DECISIONS = ["approved", "declined", "revoked"] as const;
type GlideScreenConsentDecision = (typeof GLIDE_SCREEN_CONSENT_DECISIONS)[number];

export const GLIDE_FAILURE_REASONS = ["permission", "denied", "capture", "monitor", "send", "window"] as const;
type GlideFailureReason = (typeof GLIDE_FAILURE_REASONS)[number];

export const GLIDE_SERVER_KINDS = ["local", "remote"] as const;
export type GlideServerKind = (typeof GLIDE_SERVER_KINDS)[number];

export const GLIDE_MODEL_SOURCES = ["auto", "selected"] as const;
type GlideModelSource = (typeof GLIDE_MODEL_SOURCES)[number];

export const GLIDE_REQUEST_SOURCES = ["voice", "typed"] as const;
export type GlideRequestSource = (typeof GLIDE_REQUEST_SOURCES)[number];

export const GLIDE_REQUEST_HANDLINGS = ["model", "local_command", "local_overlay", "replay", "menu"] as const;
export type GlideRequestHandling = (typeof GLIDE_REQUEST_HANDLINGS)[number];

export const GLIDE_REQUEST_OUTCOMES = [
  "done",
  "ask",
  "stopped",
  "failed",
  "cancelled",
  "replaced",
  "locked_app_other",
] as const;
export type GlideRequestOutcome = (typeof GLIDE_REQUEST_OUTCOMES)[number];

export const GLIDE_REQUEST_FAILURES = [
  "protected_app",
  "permission_prompt",
  "prompt_in_the_way",
  "control_off",
  "window_changed",
  "driver_refused",
  "step_refused",
  "unreadable_answer",
  "no_answer",
  "signed_out",
  "no_model",
  "offline",
  "busy",
  "overloaded",
  "usage_limit",
  "step_limit",
  "drag",
  "stopped",
  "assistant_failed",
  "other",
] as const;
export type GlideRequestFailure = (typeof GLIDE_REQUEST_FAILURES)[number];

export const GLIDE_APPROVAL_DECISIONS = ["approved", "declined", "expired"] as const;
export type GlideApprovalDecision = (typeof GLIDE_APPROVAL_DECISIONS)[number];

export const GLIDE_APPROVAL_VIAS = ["button", "voice", "timeout"] as const;
export type GlideApprovalVia = (typeof GLIDE_APPROVAL_VIAS)[number];

export type GlideSessionReport =
  | {
      action: "opened";
      entryPoint: GlideEntryPoint;
      inputMode: GlideInput;
      screenEnabled: boolean;
      serverKind: GlideServerKind;
      displayCount: number;
      fastMode: boolean;
      speakReplies: boolean;
      modelSource: GlideModelSource;
      model?: string | null;
    }
  | {
      action: "screen_consent";
      decision: GlideScreenConsentDecision;
      serverKind: GlideServerKind;
    }
  | {
      action: "closed";
      closeReason: GlideCloseReason;
      inputMode: GlideInput;
      screenEnabled: boolean;
      serverKind: GlideServerKind;
      durationMs: number;
      requestCount: number;
      voiceRequestCount: number;
      typedRequestCount: number;
      failedRequestCount: number;
      stopCount: number;
    }
  | {
      action: "failed";
      failureReason: GlideFailureReason;
      serverKind: GlideServerKind;
    };

export interface GlideRequestReport {
  source: GlideRequestSource;
  serverKind: GlideServerKind;
  screenEnabled: boolean;
  controlEnabled: boolean;
  fastMode: boolean;
  model?: string | null;
  handling: GlideRequestHandling;
  outcome: GlideRequestOutcome;
  causeCode?: CauseCode | null;
  failureReason?: GlideRequestFailure | null;
  durationMs: number;
  firstModelMs?: number | null;
  stepCount: number;
  actionCount: number;
  streamedActionCount: number;
  editCount: number;
  recoveryCount: number;
  repairCount: number;
  bargeInCount: number;
  displaySwitched: boolean;
  approval?: GlideApprovalDecision | null;
  approvalVia?: GlideApprovalVia | null;
}

export interface GlideAnalyticsObserver {
  onSession(report: GlideSessionReport): void;
  onRequest(report: GlideRequestReport): void;
}
