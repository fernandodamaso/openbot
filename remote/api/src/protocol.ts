import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { INGRESS_RESUME_TOKEN_LENGTH_LIMIT } from "@openbot/contracts/signal-protocol/ingress-resume";
import { MCP_RELAY_CHUNK_BYTES_LIMIT, MCP_RELAY_HOST_STATUSES } from "@openbot/contracts/signal-protocol/mcp-relay";
import {
  type SignalClientMessage,
  type SignalServerMessage,
  SLACK_DELIVERY_RESPONSE_BYTES_LIMIT,
  type SlackDeliveryStatus,
  type WebhookDeliveryStatus,
} from "@openbot/contracts/signal-protocol/messages";
import {
  TELEGRAM_BOT_ID_PATTERN,
  TELEGRAM_TEXT_LIMIT,
  type TelegramCallMethod,
  type TelegramCallParams,
} from "@openbot/contracts/signal-protocol/telegram-route";
import {
  isWatchRelaySealed,
  WATCH_RELAY_REPLY_SEALED_LIMIT,
  type WatchRelayHostStatus,
} from "@openbot/contracts/signal-protocol/watch-relay";
import { z } from "zod";

export type {
  IceServer,
  SignalClientMessage,
  SignalErrorCode,
  SignalServerMessage,
  SlackDeliveryKind,
  SlackDeliveryStatus,
  WebhookDeliveryStatus,
} from "@openbot/contracts/signal-protocol/messages";
export {
  SIGNAL_CLIENT_RECONNECT_GRACE_MS,
  SIGNAL_DEFAULT_RECONNECT_GRACE_MS,
  SIGNAL_MESSAGE_BYTES_LIMIT,
  SIGNAL_SESSIONS_ENDED_LIMIT,
  SIGNAL_TURN_CREDENTIAL_TTL_SECONDS,
  SLACK_DELIVERY_BODY_BYTES_LIMIT,
  SLACK_LEGACY_DELIVERY_BODY_BYTES_LIMIT,
  WEBHOOK_LEGACY_DELIVERY_BODY_BYTES_LIMIT,
} from "@openbot/contracts/signal-protocol/messages";
export type { RemoteTicketClaims } from "@openbot/contracts/signal-protocol/ticket";
export {
  REMOTE_TICKET_AUDIENCE,
  REMOTE_TICKET_PROTOCOL_VERSION,
} from "@openbot/contracts/signal-protocol/ticket";

const identifierSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);
const HELLO_TOKEN_LENGTH_LIMIT = 8_192;
const HOST_APP_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[\dA-Za-z.-]+)?$/u;
const MCP_BASE64_MAX_LENGTH = Math.ceil(MCP_RELAY_CHUNK_BYTES_LIMIT / 3) * 4;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;
const MCP_STATUS_SET = new Set<number>(MCP_RELAY_HOST_STATUSES);

const telegramChatIdSchema = z.int();
const telegramMessageIdSchema = z.int().positive();
const telegramTextSchema = z.string().min(1).max(TELEGRAM_TEXT_LIMIT);
const telegramKeyboardSchema = z.strictObject({
  inline_keyboard: z
    .array(
      z
        .array(
          z.strictObject({
            text: z.string().min(1).max(64),
            callback_data: z.string().refine((value) => {
              const bytes = Buffer.byteLength(value, "utf8");
              return bytes >= 1 && bytes <= 64;
            }),
          }),
        )
        .max(8),
    )
    .max(8),
});
const telegramReplyParametersSchema = z.strictObject({
  message_id: telegramMessageIdSchema,
  allow_sending_without_reply: z.boolean().optional(),
});
const telegramLinkPreviewSchema = z.strictObject({ is_disabled: z.literal(true) });
const telegramCallParamsSchemas = {
  getMe: z.strictObject({}),
  sendMessage: z.strictObject({
    chat_id: telegramChatIdSchema,
    text: telegramTextSchema,
    parse_mode: z.literal("HTML").optional(),
    message_thread_id: telegramMessageIdSchema.optional(),
    reply_parameters: telegramReplyParametersSchema.optional(),
    reply_markup: telegramKeyboardSchema.optional(),
    link_preview_options: telegramLinkPreviewSchema.optional(),
  }),
  editMessageText: z.strictObject({
    chat_id: telegramChatIdSchema,
    message_id: telegramMessageIdSchema,
    text: telegramTextSchema,
    parse_mode: z.literal("HTML").optional(),
    reply_markup: telegramKeyboardSchema.optional(),
    link_preview_options: telegramLinkPreviewSchema.optional(),
  }),
  deleteMessage: z.strictObject({ chat_id: telegramChatIdSchema, message_id: telegramMessageIdSchema }),
  setMessageReaction: z.strictObject({
    chat_id: telegramChatIdSchema,
    message_id: telegramMessageIdSchema,
    reaction: z.array(z.strictObject({ type: z.literal("emoji"), emoji: z.string().min(1).max(16) })).max(1),
  }),
  answerCallbackQuery: z.strictObject({
    callback_query_id: z.string().min(1).max(128),
    text: z.string().max(200).optional(),
    show_alert: z.boolean().optional(),
  }),
  leaveChat: z.strictObject({ chat_id: telegramChatIdSchema }),
  getFile: z.strictObject({ chat_id: telegramChatIdSchema, file_id: z.string().min(1).max(256) }),
  sendDocument: z.strictObject({
    chat_id: telegramChatIdSchema,
    file_name: z.string().min(1).max(255),
    message_thread_id: telegramMessageIdSchema.optional(),
    reply_parameters: telegramReplyParametersSchema.optional(),
  }),
} satisfies { [Method in TelegramCallMethod]: z.ZodType<TelegramCallParams[Method]> };
const telegramCall = <Method extends TelegramCallMethod>(method: Method) =>
  z.object({
    type: z.literal("telegram-call"),
    version: z.literal(1),
    requestId: identifierSchema,
    botId: z.string().regex(TELEGRAM_BOT_ID_PATTERN),
    method: z.literal(method),
    params: telegramCallParamsSchemas[method],
  });
const telegramCallSchema = z.discriminatedUnion("method", [
  telegramCall("getMe"),
  telegramCall("sendMessage"),
  telegramCall("editMessageText"),
  telegramCall("deleteMessage"),
  telegramCall("setMessageReaction"),
  telegramCall("answerCallbackQuery"),
  telegramCall("leaveChat"),
  telegramCall("getFile"),
  telegramCall("sendDocument"),
]);

export type TelegramCall = z.output<typeof telegramCallSchema>;
export type DecodedSignalClientMessage = Exclude<SignalClientMessage, { type: "telegram-call" }> | TelegramCall;

function invalidMessage(): never {
  throw new Error("Invalid signal message.");
}

function isIdentifier(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      !(
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        code === 45 ||
        code === 95
      )
    )
      return false;
  }
  return true;
}

function readIdentifier(value: unknown): string {
  if (!isIdentifier(value)) invalidMessage();
  return value;
}

function readBoundedString(value: unknown, min: number, max: number): string {
  if (typeof value !== "string" || value.length < min || value.length > max) invalidMessage();
  return value;
}

function readOptionalBoundedString(value: unknown, min: number, max: number): string | undefined {
  if (value === undefined) return undefined;
  return readBoundedString(value, min, max);
}

function readOptionalBoolean(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") invalidMessage();
  return value;
}

function readChannel(value: unknown): "team" | "remote-desktop" {
  if (value === "team" || value === "remote-desktop") return value;
  invalidMessage();
}

function readSlackStatus(value: unknown): SlackDeliveryStatus {
  if (value === 200 || value === 400 || value === 401 || value === 404 || value === 503) return value;
  invalidMessage();
}

function readWebhookStatus(value: unknown): WebhookDeliveryStatus {
  if (
    value === 200 ||
    value === 202 ||
    value === 400 ||
    value === 401 ||
    value === 404 ||
    value === 413 ||
    value === 429 ||
    value === 503
  )
    return value;
  invalidMessage();
}

function readGitHubStatus(value: unknown): 202 | 400 | 404 | 503 {
  if (value === 202 || value === 400 || value === 404 || value === 503) return value;
  invalidMessage();
}

function readWatchStatus(value: unknown): WatchRelayHostStatus {
  if (
    value === 200 ||
    value === 400 ||
    value === 401 ||
    value === 403 ||
    value === 404 ||
    value === 413 ||
    value === 429 ||
    value === 503
  )
    return value;
  invalidMessage();
}

function readMcpStatus(value: unknown): (typeof MCP_RELAY_HOST_STATUSES)[number] {
  if (typeof value === "number" && MCP_STATUS_SET.has(value)) {
    for (const status of MCP_RELAY_HOST_STATUSES) if (status === value) return status;
  }
  invalidMessage();
}

function readOptionalWebhookFormats(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 8) return undefined;
  const formats: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length === 0 || item.length > 64) return undefined;
    formats.push(item);
  }
  return formats;
}

function decodeHello(record: DynamicRecord): Extract<SignalClientMessage, { type: "hello" }> {
  const peer = record.peer;
  if (peer !== "host" && peer !== "client" && peer !== "ingress") invalidMessage();
  const token = readBoundedString(record.token, 1, INGRESS_RESUME_TOKEN_LENGTH_LIMIT);
  const ingressResume = readOptionalBoolean(record.ingressResume);
  if (token.length > HELLO_TOKEN_LENGTH_LIMIT && !(ingressResume === true && peer === "ingress")) invalidMessage();
  const appVersion =
    typeof record.appVersion === "string" &&
    record.appVersion.length <= 32 &&
    HOST_APP_VERSION_PATTERN.test(record.appVersion)
      ? record.appVersion
      : undefined;
  const multiplex = readOptionalBoolean(record.multiplex);
  const teamRelay = readOptionalBoolean(record.teamRelay);
  const peerClients = readOptionalBoolean(record.peerClients);
  const waitForHost = readOptionalBoolean(record.waitForHost);
  const slackRoute = readOptionalBoundedString(record.slackRoute, 1, 8_192);
  const discordRoute = readOptionalBoundedString(record.discordRoute, 1, 8_192);
  const webhookRoute = readOptionalBoundedString(record.webhookRoute, 1, 8_192);
  const githubRoute = readOptionalBoundedString(record.githubRoute, 1, 16_384);
  const telegramRoute = readOptionalBoundedString(record.telegramRoute, 1, 16_384);
  const queueKey = readOptionalBoundedString(record.queueKey, 0, 128);
  const webhookFormats = readOptionalWebhookFormats(record.webhookFormats);
  const watchRelay = readOptionalBoolean(record.watchRelay);
  const mcpRelay = readOptionalBoolean(record.mcpRelay);
  const goAway = readOptionalBoolean(record.goAway);
  const resumeFrom = readOptionalBoundedString(record.resumeFrom, 1, 8_192);
  const largeSlackBodies = readOptionalBoolean(record.largeSlackBodies);
  const largeWebhookBodies = readOptionalBoolean(record.largeWebhookBodies);
  return {
    type: "hello",
    version: 1,
    peer,
    token,
    ...(multiplex !== undefined ? { multiplex } : {}),
    ...(teamRelay !== undefined ? { teamRelay } : {}),
    ...(peerClients !== undefined ? { peerClients } : {}),
    ...(appVersion !== undefined ? { appVersion } : {}),
    ...(waitForHost !== undefined ? { waitForHost } : {}),
    ...(slackRoute !== undefined ? { slackRoute } : {}),
    ...(discordRoute !== undefined ? { discordRoute } : {}),
    ...(webhookRoute !== undefined ? { webhookRoute } : {}),
    ...(githubRoute !== undefined ? { githubRoute } : {}),
    ...(telegramRoute !== undefined ? { telegramRoute } : {}),
    ...(queueKey !== undefined ? { queueKey } : {}),
    ...(webhookFormats !== undefined ? { webhookFormats } : {}),
    ...(watchRelay !== undefined ? { watchRelay } : {}),
    ...(mcpRelay !== undefined ? { mcpRelay } : {}),
    ...(goAway !== undefined ? { goAway } : {}),
    ...(resumeFrom !== undefined ? { resumeFrom } : {}),
    ...(ingressResume !== undefined ? { ingressResume } : {}),
    ...(largeSlackBodies !== undefined ? { largeSlackBodies } : {}),
    ...(largeWebhookBodies !== undefined ? { largeWebhookBodies } : {}),
  };
}

export function decodeSignalClientMessage(value: unknown): DecodedSignalClientMessage {
  if (!isDynamicRecord(value) || value.version !== 1) invalidMessage();
  const type = value.type;
  if (type === "ice-candidate") {
    const connectionId = readIdentifier(value.connectionId);
    const channel = readChannel(value.channel);
    const candidate = readBoundedString(value.candidate, 1, 8_192);
    const sdpMidRaw = value.sdpMid;
    const sdpMid = sdpMidRaw === null ? null : readBoundedString(sdpMidRaw, 1, 256);
    const sdpMLineIndexRaw = value.sdpMLineIndex;
    if (
      sdpMLineIndexRaw !== null &&
      (typeof sdpMLineIndexRaw !== "number" || !Number.isSafeInteger(sdpMLineIndexRaw) || sdpMLineIndexRaw < 0)
    )
      invalidMessage();
    return { type, version: 1, connectionId, channel, candidate, sdpMid, sdpMLineIndex: sdpMLineIndexRaw };
  }
  if (type === "offer" || type === "answer") {
    return {
      type,
      version: 1,
      connectionId: readIdentifier(value.connectionId),
      channel: readChannel(value.channel),
      sdp: readBoundedString(value.sdp, 1, 60_000),
    };
  }
  if (type === "hello") return decodeHello(value);
  if (type === "ice-restart") {
    return {
      type,
      version: 1,
      connectionId: readIdentifier(value.connectionId),
      channel: readChannel(value.channel),
    };
  }
  if (type === "turn-refresh") {
    const connectionIdRaw = value.connectionId;
    return {
      type,
      version: 1,
      connectionId: connectionIdRaw === null ? null : readIdentifier(connectionIdRaw),
    };
  }
  if (type === "disconnect" || type === "team-relay-request") {
    return { type, version: 1, connectionId: readIdentifier(value.connectionId) };
  }
  if (type === "queued-delivery-ack") {
    return { type, version: 1, id: readIdentifier(value.id) };
  }
  if (type === "webhook-delivery-result") {
    return {
      type,
      version: 1,
      requestId: readIdentifier(value.requestId),
      status: readWebhookStatus(value.status),
    };
  }
  if (type === "slack-delivery-result") {
    const requestId = readIdentifier(value.requestId);
    const status = readSlackStatus(value.status);
    const contentType = value.contentType;
    if (contentType !== undefined && contentType !== "application/json" && contentType !== "text/plain")
      invalidMessage();
    const body = readOptionalBoundedString(value.body, 0, SLACK_DELIVERY_RESPONSE_BYTES_LIMIT);
    return {
      type,
      version: 1,
      requestId,
      status,
      ...(contentType !== undefined ? { contentType } : {}),
      ...(body !== undefined ? { body } : {}),
    };
  }
  if (type === "github-delivery-result") {
    return {
      type,
      version: 1,
      requestId: readIdentifier(value.requestId),
      status: readGitHubStatus(value.status),
    };
  }
  if (type === "watch-delivery-result") {
    const requestId = readIdentifier(value.requestId);
    const status = readWatchStatus(value.status);
    const sealedRaw = value.sealed;
    if (
      sealedRaw !== undefined &&
      (typeof sealedRaw !== "string" || !isWatchRelaySealed(sealedRaw, WATCH_RELAY_REPLY_SEALED_LIMIT))
    )
      invalidMessage();
    return { type, version: 1, requestId, status, ...(sealedRaw !== undefined ? { sealed: sealedRaw } : {}) };
  }
  if (type === "mcp-delivery-result") {
    const requestId = readIdentifier(value.requestId);
    const status = readMcpStatus(value.status);
    const bodyBase64 = value.bodyBase64;
    if (
      bodyBase64 !== undefined &&
      (typeof bodyBase64 !== "string" || bodyBase64.length > MCP_BASE64_MAX_LENGTH || !BASE64_PATTERN.test(bodyBase64))
    )
      invalidMessage();
    const more = readOptionalBoolean(value.more);
    return {
      type,
      version: 1,
      requestId,
      status,
      ...(bodyBase64 !== undefined ? { bodyBase64 } : {}),
      ...(more !== undefined ? { more } : {}),
    };
  }
  if (type === "ingress-routes") {
    const requestId = readIdentifier(value.requestId);
    const webhookRoute = readOptionalBoundedString(value.webhookRoute, 1, 8_192);
    const githubRoute = readOptionalBoundedString(value.githubRoute, 1, 16_384);
    const telegramRoute = readOptionalBoundedString(value.telegramRoute, 1, 16_384);
    return {
      type,
      version: 1,
      requestId,
      ...(webhookRoute !== undefined ? { webhookRoute } : {}),
      ...(githubRoute !== undefined ? { githubRoute } : {}),
      ...(telegramRoute !== undefined ? { telegramRoute } : {}),
    };
  }
  if (type === "telegram-call") return telegramCallSchema.parse(value);
  invalidMessage();
}

export function encodeSignalServerMessage(message: SignalServerMessage): string {
  return JSON.stringify(message);
}
