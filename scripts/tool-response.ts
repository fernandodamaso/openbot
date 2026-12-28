import assert from "node:assert/strict";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { OpenBotToolResponse } from "../src/backend/agent/openbot-tool-result";

export function toolResponseBody(response: OpenBotToolResponse | null): { success: boolean; value: DynamicRecord } {
  assert.ok(response, "The service answers the tool.");
  const item = response.contentItems[0];
  assert.ok(item && item.type === "inputText", "The answer is text.");
  const value = JSON.parse(item.text);
  assert.ok(isDynamicRecord(value), "The answer is a JSON object.");
  return { success: response.success, value };
}
