import { AGENT_HIDDEN_ROUTES } from "@openbot/contracts/team-protocol/agent-hidden-v1";
import { AGENT_NOTIFICATION_LEVELS_ROUTES } from "@openbot/contracts/team-protocol/agent-notification-levels-v1";
import { AGENT_TASKS_ROUTES } from "@openbot/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_BRANCHES_ROUTES } from "@openbot/contracts/team-protocol/agent-thread-branches-v1";
import { AGENT_THREAD_READS_ROUTES } from "@openbot/contracts/team-protocol/agent-thread-reads-v1";
import { BROWSER_APP_LINKS_ROUTES } from "@openbot/contracts/team-protocol/browser-app-links-v1";
import { BROWSER_HTTP_SIGN_IN_ROUTES } from "@openbot/contracts/team-protocol/browser-http-sign-in-v1";
import { BROWSER_PERMISSIONS_ROUTES } from "@openbot/contracts/team-protocol/browser-permissions-v1";
import { CHANNEL_THREADS_ROUTES } from "@openbot/contracts/team-protocol/channel-threads-v1";
import { CHANNEL_ROUTES } from "@openbot/contracts/team-protocol/channels-v1";
import { CRM_ROUTES } from "@openbot/contracts/team-protocol/crm-v1";
import { FOCUS_USE_ROUTES } from "@openbot/contracts/team-protocol/focus-use-v1";
import { MEMBER_ACCOUNT_USAGE_ROUTES } from "@openbot/contracts/team-protocol/member-account-usage-v1";
import { PROVIDER_ACCOUNTS_ROUTES } from "@openbot/contracts/team-protocol/provider-accounts-v1";
import { PUSH_NOTIFICATION_VOICE_CALL_ROUTES } from "@openbot/contracts/team-protocol/push-notification-voice-call-v1";
import { ROUTINE_FAILURE_HOLDS_ROUTES } from "@openbot/contracts/team-protocol/routine-failure-holds-v1";
import { SIDEBAR_FOLDERS_ROUTES } from "@openbot/contracts/team-protocol/sidebar-folders-v1";
import { SIDEBAR_PINS_ROUTES } from "@openbot/contracts/team-protocol/sidebar-pins-v1";
import { WORKFLOWS_ROUTES } from "@openbot/contracts/team-protocol/workflows-v1";

export const SYNC_WRITE_SCOPES = ["workflows", "messages", "channels", "workspace"] as const;

export type SyncWriteScope = (typeof SYNC_WRITE_SCOPES)[number];

const READ_ONLY_POSTS: ReadonlySet<string> = new Set([
  AGENT_HIDDEN_ROUTES.read,
  AGENT_NOTIFICATION_LEVELS_ROUTES.read,
  SIDEBAR_PINS_ROUTES.read,
  SIDEBAR_FOLDERS_ROUTES.read,
  WORKFLOWS_ROUTES.list,
  WORKFLOWS_ROUTES.get,
  WORKFLOWS_ROUTES.versions,
  WORKFLOWS_ROUTES.versionGraph,
  WORKFLOWS_ROUTES.runs,
  WORKFLOWS_ROUTES.run,
  CHANNEL_ROUTES.list,
  CHANNEL_ROUTES.read,
  CHANNEL_ROUTES.memories,
  CHANNEL_ROUTES.routines,
  CHANNEL_ROUTES.routineRuns,
  CHANNEL_THREADS_ROUTES.list,
  CRM_ROUTES.overview,
  CRM_ROUTES.customers,
  CRM_ROUTES.payments,
  CRM_ROUTES.activity,
  CRM_ROUTES.settings,
  ROUTINE_FAILURE_HOLDS_ROUTES.list,
  AGENT_TASKS_ROUTES.list,
  AGENT_TASKS_ROUTES.read,
  AGENT_THREAD_BRANCHES_ROUTES.list,
  AGENT_THREAD_READS_ROUTES.list,
  BROWSER_APP_LINKS_ROUTES.state,
  BROWSER_HTTP_SIGN_IN_ROUTES.state,
  BROWSER_PERMISSIONS_ROUTES.state,
  FOCUS_USE_ROUTES.ping,
  MEMBER_ACCOUNT_USAGE_ROUTES.list,
  PROVIDER_ACCOUNTS_ROUTES.list,
  PROVIDER_ACCOUNTS_ROUTES.usage,
  PUSH_NOTIFICATION_VOICE_CALL_ROUTES.set,
]);

const WORKSPACE_WRITE_PREFIXES = [
  AGENT_HIDDEN_ROUTES.read,
  AGENT_NOTIFICATION_LEVELS_ROUTES.read,
  SIDEBAR_PINS_ROUTES.read,
  SIDEBAR_FOLDERS_ROUTES.read,
].map((route) => `${route}/`);

function routeOf(path: string): string {
  const end = path.search(/[?#]/u);
  return end === -1 ? path : path.slice(0, end);
}

export function syncWriteScopes(method: string, path: string): readonly SyncWriteScope[] {
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD" || verb === "OPTIONS") return [];
  const route = routeOf(path);
  if (READ_ONLY_POSTS.has(route)) return [];
  if (route.startsWith("/v1/workflows/")) return ["workflows"];
  if (route.startsWith(`${CHANNEL_ROUTES.list}/`)) return ["channels"];
  if (route === CHANNEL_THREADS_ROUTES.command) return ["channels"];
  if (WORKSPACE_WRITE_PREFIXES.some((prefix) => route.startsWith(prefix))) return ["workspace"];
  return SYNC_WRITE_SCOPES;
}
