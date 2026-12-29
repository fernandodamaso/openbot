import { isDynamicRecord, isString } from "../runtime-values";
import { withChannelTaskWaitsV3 } from "./channel-task-waits-v3";
import { CHANNEL_ROUTES } from "./channels-v1";
import { teamRoutePathname } from "./route-pathname";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export const CHANNEL_TASK_WAITS_V4_CAPABILITY = "channel-task-waits-v4";

const IDENTIFIER_LIMIT = 128;
const SERVICE_NAME_LIMIT = 128;

function boundedText(value: unknown, limit: number): value is string {
  return isString(value) && value.length > 0 && value.length <= limit;
}

function invalid(): never {
  throw new Error("Invalid channel task waits.");
}

export function withChannelTaskWaitsV4(
  path: string,
  projected: TeamProtocolV2Json,
  source: unknown,
  agentWorking = false,
): TeamProtocolV2Json {
  if (teamRoutePathname(path) !== CHANNEL_ROUTES.read) return projected;
  if (!isDynamicRecord(projected) || !isDynamicRecord(source) || !Array.isArray(source.waits))
    return withChannelTaskWaitsV3(path, projected, source, agentWorking);
  const silent = source.waits.filter((wait) => isDynamicRecord(wait) && wait.reason === "service-silent");
  const others = source.waits.filter((wait) => !silent.includes(wait));
  const base = withChannelTaskWaitsV3(path, projected, { ...source, waits: others }, agentWorking);
  if (silent.length === 0 || !isDynamicRecord(base)) return base;
  const tasks = Array.isArray(base.tasks) ? base.tasks.flatMap((task) => (isDynamicRecord(task) ? [task] : [])) : [];
  const earlier = Array.isArray(base.waits) ? base.waits : [];
  if (earlier.length + silent.length > tasks.length) invalid();
  const seen = new Set<string>();
  const projectedSilent = silent.map((wait): TeamProtocolV2Json => {
    if (!isDynamicRecord(wait)) invalid();
    const { taskId, agentId, service } = wait;
    if (!boundedText(taskId, IDENTIFIER_LIMIT) || !boundedText(agentId, IDENTIFIER_LIMIT) || seen.has(taskId))
      invalid();
    if (!boundedText(service, SERVICE_NAME_LIMIT)) invalid();
    seen.add(taskId);
    const task = tasks.find((item) => item.id === taskId);
    if (task?.state !== "running" || task.ownerAgentId !== agentId) invalid();
    return { taskId, agentId, reason: "service-silent", service };
  });
  return { ...base, waits: [...earlier, ...projectedSilent] };
}
