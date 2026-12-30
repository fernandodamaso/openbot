import type { EmailAttachment, EmailInlinePart } from "@openbot/contracts/ipc";
import { EMAIL_INLINE_PICTURE_TYPES, EMAIL_LIMITS } from "@openbot/contracts/ipc";
import type { FetchMessageObject, MessageStructureObject } from "imapflow";
import { htmlToText, plainAsHtml } from "../../backend/mail-text";
import { decodePart } from "./email-text";

export interface TextPart {
  key: string;
  html: boolean;
  encoding: string | undefined;
  charset: string | undefined;
  size: number;
}

function partKey(node: MessageStructureObject): string {
  return node.part ?? "1";
}

function fileName(node: MessageStructureObject): string {
  return node.dispositionParameters?.filename ?? node.parameters?.name ?? "";
}

function isAttached(node: MessageStructureObject): boolean {
  return node.disposition?.toLowerCase() === "attachment";
}

function isAttachmentNode(node: MessageStructureObject): boolean {
  const disposition = node.disposition?.toLowerCase();
  if (disposition === "attachment") return true;
  const type = node.type.toLowerCase();
  return Boolean(fileName(node)) && disposition !== "inline" && !type.startsWith("multipart/");
}

const BASE64_LINE_BYTES = 57;
const BASE64_LINE_LENGTH = 78;

function decodedSize(node: MessageStructureObject): number {
  const size = Math.max(0, Math.floor(node.size ?? 0));
  if (node.encoding?.toLowerCase() !== "base64") return size;
  return Math.floor((size * BASE64_LINE_BYTES) / BASE64_LINE_LENGTH);
}

function walk(node: MessageStructureObject, visit: (node: MessageStructureObject) => void): void {
  visit(node);
  if (node.type.toLowerCase() === "message/rfc822") return;
  for (const child of node.childNodes ?? []) walk(child, visit);
}

function bodyNodes(structure: MessageStructureObject): MessageStructureObject[] {
  const bodies: MessageStructureObject[] = [];
  walk(structure, (node) => {
    if (!isAttachmentNode(node)) bodies.push(node);
  });
  return bodies;
}

function asTextPart(node: MessageStructureObject): TextPart {
  return {
    key: partKey(node),
    html: node.type.toLowerCase() === "text/html",
    encoding: node.encoding,
    charset: node.parameters?.charset,
    size: Math.max(0, Math.floor(node.size ?? 0)),
  };
}

export function textPart(structure: MessageStructureObject | undefined): TextPart | null {
  if (!structure) return null;
  const bodies = bodyNodes(structure);
  const node =
    bodies.find((candidate) => candidate.type.toLowerCase() === "text/plain") ??
    bodies.find((candidate) => candidate.type.toLowerCase() === "text/html");
  return node ? asTextPart(node) : null;
}

const MAX_BODY_PARTS = 100;

export interface BodySection {
  plain: TextPart[];
  html: TextPart[];
}

export interface BodyParts {
  text: TextPart[];
  html: TextPart[];
  complete: boolean;
}

function bodySections(
  structure: MessageStructureObject,
  isLeftOut: (node: MessageStructureObject) => boolean = isAttachmentNode,
): BodySection[] {
  const sections = new Map<MessageStructureObject, BodySection>();
  const collect = (node: MessageStructureObject, alternative: MessageStructureObject | null): void => {
    const type = node.type.toLowerCase();
    if (type === "message/rfc822") return;
    if ((type === "text/plain" || type === "text/html") && !isLeftOut(node)) {
      const owner = alternative ?? node;
      const section = sections.get(owner) ?? { plain: [], html: [] };
      sections.set(owner, section);
      section[type === "text/html" ? "html" : "plain"].push(asTextPart(node));
    }
    const closest = type === "multipart/alternative" ? node : alternative;
    for (const child of node.childNodes ?? []) collect(child, closest);
  };
  collect(structure, null);
  return [...sections.values()];
}

function holdsForwardedBody(structure: MessageStructureObject): boolean {
  return bodyNodes(structure).some((node) => node.type.toLowerCase() === "message/rfc822");
}

export function bodyParts(structure: MessageStructureObject | undefined): BodyParts {
  if (!structure) return { text: [], html: [], complete: false };
  const sections = bodySections(structure);
  const text = sections.flatMap((section) => (section.plain.length > 0 ? section.plain : section.html));
  const html = sections.some((section) => section.html.length > 0)
    ? sections.flatMap((section) => (section.html.length > 0 ? section.html : section.plain))
    : [];
  return {
    text: text.slice(0, MAX_BODY_PARTS),
    html: html.slice(0, MAX_BODY_PARTS),
    complete: text.length <= MAX_BODY_PARTS && html.length <= MAX_BODY_PARTS && !holdsForwardedBody(structure),
  };
}

export function readSections(structure: MessageStructureObject | undefined): BodySection[] {
  return structure ? bodySections(structure) : [];
}

export function parsedSections(structure: MessageStructureObject | undefined): BodySection[] {
  return structure ? bodySections(structure, isAttached) : [];
}

export function htmlAlternatives(structure: MessageStructureObject | undefined, { key }: TextPart): TextPart[] {
  if (!structure) return [];
  return bodySections(structure).find(({ plain }) => plain.some((part) => part.key === key))?.html ?? [];
}

export function contentIdOf(value: string | undefined): string {
  return (value ?? "").trim().replace(/^<|>$/gu, "").trim();
}

const SHOWN_PICTURE_TYPES = new Set<string>([
  ...EMAIL_INLINE_PICTURE_TYPES,
  "image/jpg",
  "image/pjpeg",
  "application/octet-stream",
]);

function isShownPicture(node: MessageStructureObject): boolean {
  return SHOWN_PICTURE_TYPES.has(node.type.toLowerCase()) && decodedSize(node) <= EMAIL_LIMITS.inlinePictureBytes;
}

function isUnshownPicture(node: MessageStructureObject): boolean {
  return node.type.toLowerCase().startsWith("image/") && !isShownPicture(node);
}

export function inlinePartsOf(
  structure: MessageStructureObject | undefined,
  used: ReadonlySet<string>,
): EmailInlinePart[] {
  if (!structure) return [];
  const found: EmailInlinePart[] = [];
  walk(structure, (node) => {
    if (found.length >= EMAIL_LIMITS.inlinePictures || !isShownPicture(node)) return;
    const contentId = contentIdOf(node.id);
    if (!contentId || contentId.length > EMAIL_LIMITS.contentId || /[\s<>]/u.test(contentId)) return;
    if (!used.has(contentId.toLowerCase())) return;
    found.push({ contentId, part: partKey(node), size: decodedSize(node) });
  });
  return found;
}

export function attachmentsOf(structure: MessageStructureObject | undefined): EmailAttachment[] {
  if (!structure) return [];
  const files: MessageStructureObject[] = [];
  const pictures: MessageStructureObject[] = [];
  walk(structure, (node) => {
    if (isAttachmentNode(node)) files.push(node);
    else if (isUnshownPicture(node)) pictures.push(node);
  });
  return [...files, ...pictures].slice(0, EMAIL_LIMITS.attachments).map((node) => ({
    name: fileName(node).slice(0, EMAIL_LIMITS.fileName),
    size: decodedSize(node),
    type: node.type.toLowerCase().slice(0, EMAIL_LIMITS.mimeType),
    part: partKey(node),
  }));
}

export function hasAttachments(structure: MessageStructureObject | undefined): boolean {
  let found = false;
  if (structure) walk(structure, (node) => (found ||= isAttachmentNode(node)));
  return found;
}

function partSource(message: FetchMessageObject, part: TextPart): string | null {
  const content = message.bodyParts?.get(part.key);
  if (!content) return null;
  const decoded = message.binaryParts?.has(part.key) ?? false;
  return decodePart(content, { encoding: part.encoding, charset: part.charset, decoded });
}

export function partText(message: FetchMessageObject, part: TextPart): string | null {
  const text = partSource(message, part);
  if (text === null) return null;
  return part.html ? htmlToText(text) : text;
}

export function partHtml(message: FetchMessageObject, part: TextPart): string | null {
  const text = partSource(message, part);
  if (text === null || part.html) return text;
  return plainAsHtml(text);
}
