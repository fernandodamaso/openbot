import {
  WORKFLOW_EMAIL_ACTIONS,
  WORKFLOW_EMAIL_BODY_LIMIT,
  WORKFLOW_EMAIL_TRIGGER_MAILBOX,
  type WorkflowEmailAction,
  type WorkflowGraph,
  type WorkflowNode,
} from "@openbot/contracts/ipc";
import { isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { externalEvent, externalEventText } from "../webhook-trigger";
import { withoutEvents } from "./github-output";

export interface WorkflowEmailArrival {
  accountId: string;
  folderPath: string;
  uid: number | null;
  messageId: string | null;
  from: { name: string; address: string };
  subject: string;
  at: string;
  files: boolean;
  automatic: "auto-replied" | "auto-generated" | null;
}

export interface WorkflowEmailMail {
  ref: { folderPath: string; uid: number };
  text: string;
  truncated: boolean;
}

export interface WorkflowEmailSend {
  reply: { ref: { folderPath: string; uid: number }; subject: string; from: string } | null;
  to: string[];
  subject: string;
  text: string;
  draft: boolean;
  knownToRecipients: string;
}

interface EmailTriggerMessage {
  accountId: string;
  folderPath: string;
  uid: number;
  messageId: string | null;
  from: string;
  subject: string;
  writtenBySender: string;
}

const EVENT_TYPE = "email.received";

function text(node: WorkflowNode, key: string): string {
  const value = node.fields[key];
  return typeof value === "string" ? value.trim() : "";
}

const NAMED_ADDRESS = /<([^<>\s]+)>/;

export function workflowEmailAddresses(value: string): string[] {
  return value
    .split(/[,;\n]+/)
    .flatMap((part) => {
      const named = NAMED_ADDRESS.exec(part)?.[1];
      return named ? [named] : part.split(/\s+/);
    })
    .map((part) => part.trim().toLocaleLowerCase())
    .filter((part) => part.includes("@"));
}

function senderMatches(filter: string, address: string): boolean {
  const wanted = workflowEmailAddresses(filter);
  if (wanted.length === 0) return true;
  const sender = address.toLocaleLowerCase();
  return wanted.some((entry) => (entry.startsWith("@") ? sender.endsWith(entry) : sender === entry));
}

function emailTriggerMatches(node: WorkflowNode, arrival: WorkflowEmailArrival): boolean {
  if (node.kind !== "trigger" || node.fields.trigger !== "email") return false;
  if (text(node, "connectionId") !== arrival.accountId) return false;
  const folder = text(node, "folder");
  if (folder && folder !== arrival.folderPath) return false;
  if (!senderMatches(text(node, "from"), arrival.from.address)) return false;
  if (node.fields.files === "only" && !arrival.files) return false;
  const contains = text(node, "text").toLocaleLowerCase();
  return !contains || arrival.subject.toLocaleLowerCase().includes(contains);
}

function sendsEmail(graph: WorkflowGraph): boolean {
  return graph.nodes.some((node) => node.kind === "output" && node.fields.target === "email");
}

export function emailTriggerAccepts(node: WorkflowNode, graph: WorkflowGraph, arrival: WorkflowEmailArrival): boolean {
  if (arrival.automatic !== null && sendsEmail(graph)) return false;
  return emailTriggerMatches(node, arrival);
}

export function workflowEmailPayload(nodeId: string, arrival: WorkflowEmailArrival, mail: WorkflowEmailMail): string {
  const body = mail.text.slice(0, WORKFLOW_EMAIL_BODY_LIMIT);
  return externalEventText({
    version: 1,
    id: arrival.messageId ?? `${mail.ref.folderPath}:${mail.ref.uid}`,
    triggerId: nodeId,
    type: EVENT_TYPE,
    receivedAt: arrival.at,
    data: {
      accountId: arrival.accountId,
      folderPath: mail.ref.folderPath,
      uid: mail.ref.uid,
      messageId: arrival.messageId,
      from: arrival.from.address,
      fromName: arrival.from.name,
      subject: arrival.subject,
      text: body,
      truncated: mail.truncated || body.length < mail.text.length,
      files: arrival.files,
    },
  });
}

export function emailTriggerMessage(payload: string | null): EmailTriggerMessage | null {
  const data = externalEvent(payload, EVENT_TYPE)?.data;
  if (!data) return null;
  const { accountId, folderPath, uid, messageId, from, fromName, subject, text: body } = data;
  if (!isString(accountId) || !isString(folderPath) || !isString(from) || !isString(subject)) return null;
  if (typeof uid !== "number" || !Number.isSafeInteger(uid)) return null;
  return {
    accountId,
    folderPath,
    uid,
    messageId: isString(messageId) ? messageId : null,
    from,
    subject,
    writtenBySender: [from, fromName, subject, messageId, body].filter(isString).join("\n"),
  };
}

function knownToRecipients(to: readonly string[], trigger: EmailTriggerMessage | null): string {
  if (!trigger) return "";
  const sender = trigger.from.trim().toLocaleLowerCase();
  return to.every((address) => address.toLocaleLowerCase() === sender) ? trigger.writtenBySender : "";
}

export type EmailOutputPlan = { accountId: string; send: WorkflowEmailSend } | { error: string };

export function emailOutputPlan(
  node: WorkflowNode,
  input: string,
  subject: string,
  recipients: string,
  trigger: EmailTriggerMessage | null,
): EmailOutputPlan {
  const action: WorkflowEmailAction = node.fields.action === "send" ? "send" : WORKFLOW_EMAIL_ACTIONS[0];
  const chosen = text(node, "connectionId") || WORKFLOW_EMAIL_TRIGGER_MAILBOX;
  const accountId = chosen === WORKFLOW_EMAIL_TRIGGER_MAILBOX ? (trigger?.accountId ?? "") : chosen;
  if (!accountId) return { error: sourceText("error.workflow.emailNoMessage") };
  const body = withoutEvents(input).trim();
  if (!body && input.trim()) return { error: sourceText("error.workflow.githubEventText") };
  const draft = node.fields.mode === "draft";
  if (action === "send") {
    const to = workflowEmailAddresses(recipients).filter((address) => !address.startsWith("@"));
    if (to.length === 0) return { error: sourceText("error.workflow.emailNoRecipient") };
    const title = subject.trim();
    if (!title) return { error: sourceText("error.workflow.emailNoSubject") };
    return {
      accountId,
      send: { reply: null, to, subject: title, text: body, draft, knownToRecipients: knownToRecipients(to, trigger) },
    };
  }
  if (!trigger || trigger.accountId !== accountId) return { error: sourceText("error.workflow.emailNoMessage") };
  return {
    accountId,
    send: {
      reply: {
        ref: { folderPath: trigger.folderPath, uid: trigger.uid },
        subject: trigger.subject,
        from: trigger.from,
      },
      to: [trigger.from],
      subject: trigger.subject,
      text: body,
      draft,
      knownToRecipients: knownToRecipients([trigger.from], trigger),
    },
  };
}
