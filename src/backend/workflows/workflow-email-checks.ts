import {
  WORKFLOW_EMAIL_ACTIONS,
  WORKFLOW_EMAIL_FILES,
  WORKFLOW_EMAIL_MODES,
  WORKFLOW_EMAIL_TRIGGER_MAILBOX,
  type WorkflowEmailFolders,
  type WorkflowGraph,
  type WorkflowNode,
} from "@openbot/contracts/ipc";
import { isOneOf, isString } from "@openbot/contracts/runtime-values";
import type { Effect } from "effect";
import { workflowEmailAddresses } from "./email-matching";
import { workflowFieldsKey } from "./workflow-access";

export interface WorkflowEmailAccess {
  sendRefusal(): string | null;
  mailboxes(): Effect.Effect<readonly WorkflowEmailFolders[] | null>;
}

const INBOX = "INBOX";
const TEXT_FILTERS = ["connectionId", "folder", "from", "text"] as const;
const isEmailTrigger = (node: WorkflowNode) => node.kind === "trigger" && node.fields.trigger === "email";
const isEmailOutput = (node: WorkflowNode) => node.kind === "output" && node.fields.target === "email";
const isSet = (value: unknown) => value !== undefined && value !== "";

export function emailFieldProblem(node: WorkflowNode, names: ReadonlySet<string>): string | null {
  if (isEmailTrigger(node)) return emailTriggerProblem(node, names);
  if (isEmailOutput(node)) return emailOutputProblem(node, names);
  return null;
}

function emailTriggerProblem({ fields }: WorkflowNode, names: ReadonlySet<string>): string | null {
  const changed = (name: string) => names.has("trigger") || names.has(name);
  const wrong = TEXT_FILTERS.find((name) => changed(name) && isSet(fields[name]) && !isString(fields[name]));
  if (wrong) return `${wrong} must be text, or the email trigger ignores it.`;
  if (changed("files") && isSet(fields.files) && !isOneOf(WORKFLOW_EMAIL_FILES, fields.files))
    return `files "${String(fields.files)}" is unknown, so the email trigger would start for every email. Set files to only for emails with files, or to any.`;
  const from = isString(fields.from) ? fields.from.trim() : "";
  if (changed("from") && from && workflowEmailAddresses(from).length === 0)
    return `from "${from}" has no email address, so the email trigger would start for every sender. Set from to an address or @domain, or leave it out for every sender.`;
  return null;
}

function emailOutputProblem({ fields }: WorkflowNode, names: ReadonlySet<string>) {
  const changed = (name: string) => names.has("target") || names.has(name);
  if (changed("mode") && !isOneOf(WORKFLOW_EMAIL_MODES, fields.mode))
    return "the email output has no mode, so it would send with no Send card. Set mode to draft, or to send only if the user asked to send without a check.";
  if (changed("action") && isSet(fields.action) && !isOneOf(WORKFLOW_EMAIL_ACTIONS, fields.action))
    return "action must be reply or send.";
  if (changed("to") && isSet(fields.to) && fields.action !== "send")
    return "to works only with action send. Without it, the email goes to the sender of the email that started the run.";
  return null;
}

export function changedEmailNodes(before: WorkflowGraph, after: WorkflowGraph): WorkflowNode[] {
  const saved = new Map(before.nodes.map((node) => [node.id, workflowFieldsKey(node)]));
  return after.nodes.filter(
    (node) => (isEmailTrigger(node) || isEmailOutput(node)) && saved.get(node.id) !== workflowFieldsKey(node),
  );
}

function pathInto(graph: WorkflowGraph, outputId: string): string {
  const ids = new Set([outputId]);
  for (const id of ids) for (const edge of graph.edges) if (edge.to === id) ids.add(edge.from);
  const nodes = graph.nodes
    .filter((node) => ids.has(node.id))
    .map((node) => JSON.stringify([node.id, workflowFieldsKey(node), node.schedule ?? null]));
  const edges = graph.edges
    .filter((edge) => ids.has(edge.to))
    .map((edge) => JSON.stringify([edge.from, edge.to, edge.type, edge.branch ?? null]));
  return JSON.stringify([nodes.sort(), edges.sort()]);
}

function emailSendPaths(graph: WorkflowGraph): Map<string, string> {
  const sends = graph.nodes.filter((node) => isEmailOutput(node) && node.fields.mode !== "draft");
  return new Map(sends.map((node) => [node.id, pathInto(graph, node.id)]));
}

export function changesEmailSend(before: WorkflowGraph, after: WorkflowGraph): boolean {
  const saved = emailSendPaths(before);
  return [...emailSendPaths(after)].some(([id, path]) => saved.get(id) !== path);
}

export function emailMailboxProblem(node: WorkflowNode, mailboxes: readonly WorkflowEmailFolders[]): string | null {
  const { connectionId, folder } = node.fields;
  if (isEmailOutput(node) && (!isSet(connectionId) || connectionId === WORKFLOW_EMAIL_TRIGGER_MAILBOX)) return null;
  const mailbox = mailboxes.find((entry) => entry.accountId === connectionId);
  if (!mailbox) {
    const known = mailboxes.map((entry) => `${entry.accountId} (${entry.address})`).join(", ");
    return `connectionId must be the id of a mailbox. Mailboxes: ${known}.`;
  }
  const paths = new Set([INBOX, ...mailbox.folders.map((entry) => entry.path)]);
  if (!isEmailTrigger(node) || !isSet(folder) || (isString(folder) && paths.has(folder))) return null;
  const watched = [...paths].map((path) => `"${path}"`).join(", ");
  return `an email trigger never starts for the folder "${String(folder)}". OpenBot sees new mail only in the inbox and in the folders of its sorting rules: ${watched}. Use one of these, or leave folder out for all of them.`;
}
