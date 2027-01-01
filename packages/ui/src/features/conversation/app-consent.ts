import { type AgentPromptQuestion, MCP_ELICITATION_DECISION_QUESTION_ID } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source-english";
import type { ApprovalDetail } from "./ApprovalDetails";
import { markdownPlainText } from "./MarkdownMessageText";

const ALLOW_ONCE = sourceText("status.agent.mcpConsentAllowOnce");
const ALLOW_ALWAYS = sourceText("status.agent.mcpConsentAllowAlways");
const DECLINE = sourceText("status.agent.mcpConsentDecline");

export interface AppConsent {
  question: AgentPromptQuestion;
  allowOnce: { label: string; scope: string };
  allowAlways: { label: string; scope: string } | null;
  decline: string;
  action: string;
  inputs: ApprovalDetail[];
}

export function appConsent(questions: readonly AgentPromptQuestion[]): AppConsent | null {
  const [question] = questions;
  if (!question || questions.length !== 1 || question.id !== MCP_ELICITATION_DECISION_QUESTION_ID) return null;
  if (question.multiSelect || question.question.trim().includes("\n")) return null;
  const options = question.options ?? [];
  const always = options.find((option) => option.label === ALLOW_ALWAYS);
  const once = options.find((option) => option.label === ALLOW_ONCE);
  const known = options.every(({ label }) => label === ALLOW_ONCE || label === ALLOW_ALWAYS || label === DECLINE);
  if (!known || !once || !options.some(({ label }) => label === DECLINE)) return null;
  const [action = "", ...inputs] = (question.detail ?? "").split("\n").map((line) => markdownPlainText(line).trim());
  return {
    question,
    allowOnce: { label: once.label, scope: once.description },
    allowAlways: always ? { label: always.label, scope: always.description } : null,
    decline: DECLINE,
    action,
    inputs: inputs.filter(Boolean).map(consentInput),
  };
}

function consentInput(line: string): ApprovalDetail {
  const nameEnd = line.indexOf(": ");
  return nameEnd > 0 ? { name: line.slice(0, nameEnd), value: line.slice(nameEnd + 2) } : { value: line };
}
