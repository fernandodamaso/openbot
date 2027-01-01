import type { AgentApproval } from "@openbot/contracts/ipc";
import { sourceTextValues } from "@openbot/i18n";

export interface AppToolCall {
  app: string;
  tool: string;
}

export interface AppToolInputField {
  name: string;
  value: string;
}

export function appToolCall(approval: AgentApproval): AppToolCall | null {
  if (approval.kind !== "permissions" || !approval.reason) return null;
  const values = sourceTextValues(approval.reason, "status.agent.mcpToolApproval");
  const app = values?.app?.trim();
  const tool = values?.tool?.trim();
  return app && tool ? { app, tool: sentence(tool) } : null;
}

export function appToolInputFields(input: string | null): AppToolInputField[] | null {
  if (!input) return null;
  try {
    return objectFields(JSON.parse(input));
  } catch {
    return null;
  }
}

function sentence(text: string): string {
  return `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
}

function objectFields(value: unknown): AppToolInputField[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0) return null;
  const readable = entries.map(([name]) => sentence(name.replaceAll(/[_-]+/gu, " ").trim() || name));
  const names = new Set(readable).size === readable.length ? readable : entries.map(([name]) => name);
  return entries.map(([, field], index) => ({
    name: names[index] ?? "",
    value: fieldText(field),
  }));
}

function fieldText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    const items = value.map(plainText);
    return items.length > 0 && items.every((item) => item !== null) ? items.join("\n") : JSON.stringify(value, null, 2);
  }
  const entries = Object.entries(value).map(([name, field]) => {
    const text = plainText(field);
    const label = plainText(name);
    return text === null || label === null ? null : `${label}: ${text}`;
  });
  return entries.length > 0 && entries.every((entry) => entry !== null)
    ? entries.join("\n")
    : JSON.stringify(value, null, 2);
}

function plainText(value: unknown): string | null {
  if (typeof value === "string") return value.trim() === "" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) ? null : value;
  return typeof value === "object" ? null : JSON.stringify(value);
}
