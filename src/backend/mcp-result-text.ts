import { isDeepStrictEqual } from "node:util";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";

const BINARY_TEXT_MIN_CHARS = 1_024;
const BASE64_TEXT = /^[A-Za-z0-9+/]+={0,2}$/u;
const FIELDS_SENT_AS_BARE_TEXT = new Set(["result", "openbotNote"]);

export function withResultAsText<T extends object>(message: T): T {
  if (!("result" in message) || !isDynamicRecord(message.result)) return message;
  const { content, structuredContent } = message.result;
  if (!Array.isArray(content)) return message;
  const data = dataMissingFromText(content, structuredContent);
  if (data === null && !content.some(isResourceLink)) return message;
  return {
    ...message,
    result: {
      ...message.result,
      content: [
        ...content.map((item: unknown) => (isResourceLink(item) ? textItem(JSON.stringify(item)) : item)),
        ...(data === null ? [] : [textItem(data)]),
      ],
    },
  };
}

export function dataMissingFromText(content: readonly unknown[], structuredContent: unknown): string | null {
  if (!isDynamicRecord(structuredContent)) return null;
  const fields = Object.entries(structuredContent);
  if (fields.length === 0) return null;
  if (content.length === 0) return JSON.stringify(structuredContent);
  const texts = content.flatMap((item) =>
    isDynamicRecord(item) && item.type === "text" && isString(item.text) ? [readText(item.text)] : [],
  );
  const shown = fields.every(
    ([name, value]) =>
      texts.some(({ json }) => isDynamicRecord(json) && hasField(json, name, value)) ||
      (FIELDS_SENT_AS_BARE_TEXT.has(name) &&
        (texts.some((text) => isTextOf(text, value)) || isListOfTexts(value, texts))),
  );
  return shown ? null : jsonWithoutBinaryText(structuredContent);
}

export function jsonWithoutBinaryText(data: DynamicRecord): string {
  return JSON.stringify(data, (_key, value) =>
    isString(value) && isBinaryText(value) ? `[${value.length} characters of base64 data]` : value,
  );
}

function isBinaryText(value: string): boolean {
  if (value.length < BINARY_TEXT_MIN_CHARS) return false;
  return (value.startsWith("data:") && value.includes(";base64,")) || BASE64_TEXT.test(value.replace(/\r?\n/gu, ""));
}

interface ReadText {
  text: string;
  json: unknown;
}

function readText(text: string): ReadText {
  try {
    return { text, json: JSON.parse(text) };
  } catch {
    return { text, json: undefined };
  }
}

function isTextOf({ text, json }: ReadText, value: unknown): boolean {
  return text === value || isDeepStrictEqual(json, value);
}

function isListOfTexts(value: unknown, texts: readonly ReadText[]): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length === texts.length &&
    texts.every((text, index) => isTextOf(text, value[index]))
  );
}

function hasField(record: DynamicRecord, name: string, value: unknown): boolean {
  return Object.hasOwn(record, name) && isDeepStrictEqual(record[name], value);
}

function textItem(text: string): { type: "text"; text: string } {
  return { type: "text", text };
}

function isResourceLink(item: unknown): boolean {
  return isDynamicRecord(item) && item.type === "resource_link";
}
