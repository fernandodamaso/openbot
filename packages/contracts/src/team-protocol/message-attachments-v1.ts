import { INPUT_LIMITS } from "../input-limits";
import { type AttachmentSummary, isAttachmentSummary } from "../ipc-attachments";
import { isIdentifier } from "../ipc-bounded-values";
import { type DynamicRecord, isDynamicRecord, isString } from "../runtime-values";
import { addAttachmentDimensions } from "./attachment-dimensions-v1";
import { teamRoutePathname } from "./route-pathname";

export const MESSAGE_ATTACHMENTS_CAPABILITY = "message-attachments-v1";

export const RELEASED_MESSAGE_ATTACHMENTS = 10;

const MAXIMUM_DEPTH = 12;
const MORE_ATTACHMENTS_LIMIT = INPUT_LIMITS.messageAttachments - RELEASED_MESSAGE_ATTACHMENTS;
const DRAFT_ID_LISTS = [
  { list: "attachmentDraftIds", more: "moreAttachmentDraftIds" },
  { list: "keepAttachmentIds", more: "moreKeepAttachmentIds" },
] as const;

export type HiddenAttachmentsNote = (names: readonly string[]) => string;

export function messageAttachmentLimit(supported: boolean) {
  return supported ? INPUT_LIMITS.messageAttachments : RELEASED_MESSAGE_ATTACHMENTS;
}

export function hasTooManyAttachmentIds(value: unknown): boolean {
  return (
    isDynamicRecord(value) &&
    DRAFT_ID_LISTS.reduce((total, { list }) => total + (Array.isArray(value[list]) ? value[list].length : 0), 0) >
      RELEASED_MESSAGE_ATTACHMENTS
  );
}

function longAttachments(value: DynamicRecord): AttachmentSummary[] | null {
  const { attachments } = value;
  return isString(value.id) &&
    isString(value.text) &&
    Array.isArray(attachments) &&
    attachments.length > RELEASED_MESSAGE_ATTACHMENTS &&
    attachments.every(isAttachmentSummary)
    ? attachments
    : null;
}

function eachRecord(value: unknown, visit: (record: DynamicRecord) => void, depth = 0): void {
  if (depth > MAXIMUM_DEPTH) return;
  if (Array.isArray(value)) {
    for (const item of value) eachRecord(item, visit, depth + 1);
    return;
  }
  if (!isDynamicRecord(value)) return;
  visit(value);
  for (const child of Object.values(value)) eachRecord(child, visit, depth + 1);
}

function hasLongAttachments(value: unknown, depth = 0): boolean {
  if (depth > MAXIMUM_DEPTH) return false;
  if (Array.isArray(value)) return value.some((item) => hasLongAttachments(item, depth + 1));
  if (!isDynamicRecord(value)) return false;
  if (longAttachments(value)) return true;
  for (const key in value) if (Object.hasOwn(value, key) && hasLongAttachments(value[key], depth + 1)) return true;
  return false;
}

export function splitMessageAttachments<T>(value: T, hiddenNote: HiddenAttachmentsNote | null): T {
  if (!hasLongAttachments(value)) return value;
  const split = structuredClone(value);
  eachRecord(split, (record) => {
    const attachments = longAttachments(record);
    if (!attachments) return;
    const more = attachments.slice(RELEASED_MESSAGE_ATTACHMENTS);
    Object.assign(record, { attachments: attachments.slice(0, RELEASED_MESSAGE_ATTACHMENTS) });
    if (!hiddenNote) Object.assign(record, { moreAttachments: more });
    else if (isString(record.author))
      Object.assign(record, {
        text: [record.text, hiddenNote(more.map(({ name }) => name))].filter(Boolean).join("\n\n"),
      });
  });
  return split;
}

function wireCopy(attachment: AttachmentSummary): AttachmentSummary {
  return {
    id: attachment.id,
    name: attachment.name,
    size: attachment.size,
    kind: attachment.kind,
    mimeType: attachment.mimeType,
    previewKind: attachment.previewKind,
    previewUrl: attachment.previewUrl,
  };
}

function moreAttachmentsById(source: unknown): Map<string, AttachmentSummary[]> {
  const found = new Map<string, AttachmentSummary[]>();
  eachRecord(source, ({ id, moreAttachments }) => {
    if (
      isString(id) &&
      Array.isArray(moreAttachments) &&
      moreAttachments.length <= MORE_ATTACHMENTS_LIMIT &&
      moreAttachments.every(isAttachmentSummary)
    )
      found.set(id, moreAttachments.map(wireCopy));
  });
  return found;
}

export function addMoreAttachments(target: unknown, source: unknown): void {
  const found = moreAttachmentsById(source);
  if (found.size === 0) return;
  eachRecord(target, (record) => {
    const more = isString(record.id) && Array.isArray(record.attachments) ? found.get(record.id) : undefined;
    if (more) Object.assign(record, { moreAttachments: more.map(wireCopy) });
  });
}

export function mergeMoreAttachments(target: unknown, source: unknown): void {
  const found = moreAttachmentsById(source);
  if (found.size === 0) return;
  eachRecord(target, (record) => {
    const more = isString(record.id) ? found.get(record.id) : undefined;
    const { attachments } = record;
    if (!more || !Array.isArray(attachments) || !attachments.every(isAttachmentSummary)) return;
    const shown = new Set(attachments.map(({ id }) => id));
    Object.assign(record, {
      attachments: [...attachments, ...more.filter(({ id }) => !shown.has(id)).map(wireCopy)],
    });
    Reflect.deleteProperty(record, "moreAttachments");
  });
  addAttachmentDimensions(target, source);
}

function sendsAttachmentIds(method: string, path: string): boolean {
  return method === "POST" && /^\/v1\/agents\/[^/]+\/(?:messages|queue\/update)$/u.test(teamRoutePathname(path));
}

export function splitAttachmentIds<T>(method: string, path: string, value: T): T {
  if (!sendsAttachmentIds(method, path) || !isDynamicRecord(value)) return value;
  const split = { ...value };
  for (const { list, more } of DRAFT_ID_LISTS) {
    const ids = value[list];
    if (!Array.isArray(ids) || ids.length <= RELEASED_MESSAGE_ATTACHMENTS) continue;
    Object.assign(split, {
      [list]: ids.slice(0, RELEASED_MESSAGE_ATTACHMENTS),
      [more]: ids.slice(RELEASED_MESSAGE_ATTACHMENTS),
    });
  }
  return split;
}

export function moreAttachmentIdFields(method: string, path: string, value: unknown): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  if (!sendsAttachmentIds(method, path) || !isDynamicRecord(value)) return fields;
  for (const { more } of DRAFT_ID_LISTS) {
    const ids = value[more];
    if (ids === undefined) continue;
    if (!Array.isArray(ids) || ids.length > MORE_ATTACHMENTS_LIMIT || !ids.every(isIdentifier))
      throw new Error("Invalid message attachments.");
    fields[more] = ids;
  }
  return fields;
}
