import {
  CancelledNotificationSchema,
  ErrorCode,
  isJSONRPCErrorResponse,
  isJSONRPCNotification,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  type JSONRPCErrorResponse,
  type JSONRPCMessage,
  type JSONRPCRequest,
  type JSONRPCResultResponse,
  type RequestId,
} from "@modelcontextprotocol/sdk/types.js";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Exit } from "effect";
import type { McpFormAnswer } from "./mcp-approval-relay";

interface McpServerForm {
  tool: string;
  message: string;
  requestedSchema: DynamicRecord;
}

export interface StdioMcpForms {
  limitMs: number;
  ask: (form: McpServerForm, signal: AbortSignal) => Effect.Effect<McpFormAnswer | null>;
}

const logger = createOpenBotLogger("mcp-stdio-forms");

interface OpenCall {
  readonly tool: string;
  readonly startedAt: number;
  readonly ended: AbortController;
  note: string | null;
}

const SEVERAL_CALLS_TEXT =
  "This app asks for the user's approval while it runs several calls, so OpenBot cannot tell which call the approval is for. OpenBot did not approve it. Call the tools of this app one at a time.";

const CLOSED_CARD_NOTE =
  "OpenBot note: the approval card of this app closed before the user answered. The result above shows what the app did without an answer. Ask the user before you try it again.";

export class StdioMcpCalls {
  readonly #calls = new Map<RequestId, OpenCall>();
  readonly #forms = new Map<RequestId, AbortController>();

  start(request: JSONRPCRequest, startedAt = Date.now()): void {
    const name = request.params?.name;
    this.#calls.set(request.id, {
      tool: isString(name) ? name : "",
      startedAt,
      ended: new AbortController(),
      note: null,
    });
  }

  cancel(id: RequestId): void {
    this.#calls.get(id)?.ended.abort();
  }

  finish(id: RequestId): { note: string | null } | null {
    const call = this.#calls.get(id);
    if (!call) return null;
    this.#calls.delete(id);
    call.ended.abort();
    return call;
  }

  finishAll(): void {
    for (const id of [...this.#calls.keys()]) this.finish(id);
  }

  withdrawsForm(message: JSONRPCMessage): boolean {
    if (!isJSONRPCNotification(message) || message.method !== "notifications/cancelled") return false;
    const cancelled = CancelledNotificationSchema.safeParse(message);
    const id = cancelled.success ? cancelled.data.params.requestId : undefined;
    const form = id === undefined ? undefined : this.#forms.get(id);
    if (id === undefined || !form) return false;
    this.#forms.delete(id);
    form.abort();
    return true;
  }

  readonly answerForm = Effect.fn("StdioMcpCalls.answerForm")(function* (
    this: StdioMcpCalls,
    request: JSONRPCRequest,
    forms: StdioMcpForms,
  ): Effect.fn.Return<JSONRPCResultResponse | JSONRPCErrorResponse | null> {
    const open = [...this.#calls.values()].filter(({ ended }) => !ended.signal.aborted);
    const [call] = open;
    const refuse = (message: string): JSONRPCErrorResponse => ({
      jsonrpc: "2.0",
      id: request.id,
      error: { code: ErrorCode.InvalidRequest, message },
    });
    if (open.length > 1) return refuse(SEVERAL_CALLS_TEXT);
    const { mode, message, requestedSchema } = request.params ?? {};
    if (!call || (mode !== undefined && mode !== "form") || !isDynamicRecord(requestedSchema))
      return refuse(sourceText("error.backend.mcpApprovalUnavailable"));
    const closed = new AbortController();
    this.#forms.set(request.id, closed);
    const leftMs = call.startedAt + forms.limitMs - Date.now();
    const timer = setTimeout(() => closed.abort(), Math.max(leftMs, 0));
    const form = { tool: call.tool, message: isString(message) ? message : "", requestedSchema };
    const asked: Exit.Exit<McpFormAnswer | null> =
      leftMs <= 0
        ? Exit.succeed({ action: "cancel", content: null })
        : yield* Effect.exit(
            Effect.suspend(() => forms.ask(form, AbortSignal.any([closed.signal, call.ended.signal]))),
          );
    clearTimeout(timer);
    if (!this.#forms.delete(request.id)) return null;
    if (Exit.isFailure(asked)) {
      logger.warn("OpenBot could not show the form of an MCP server.", { cause: toLogValue(asked.cause) });
      return refuse(sourceText("error.backend.mcpApprovalUnavailable"));
    }
    const answer = asked.value;
    if (!answer) return refuse(sourceText("error.backend.mcpApprovalNobodyAnswers"));
    const { action, content } = answer;
    call.note = action === "cancel" ? CLOSED_CARD_NOTE : null;
    return {
      jsonrpc: "2.0",
      id: request.id,
      result: action === "accept" ? { action, content: content ?? {} } : { action },
    };
  });
}

export function asksForForm(message: JSONRPCMessage): message is JSONRPCRequest {
  return isJSONRPCRequest(message) && message.method === "elicitation/create";
}

export function withFormNote<Message extends JSONRPCMessage>(message: Message, note: string | null): Message {
  if (note === null) return message;
  if (isJSONRPCErrorResponse(message))
    return { ...message, error: { ...message.error, message: `${message.error.message}\n${note}` } };
  if (!isJSONRPCResultResponse(message) || !Array.isArray(message.result.content)) return message;
  const content: unknown[] = message.result.content;
  return { ...message, result: { ...message.result, content: [...content, { type: "text", text: note }] } };
}
