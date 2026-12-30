import { type AgentPromptQuestion, promptQuestionDetail } from "./ipc-conversation-messages";
import { type WatchQuestion, watchText } from "./watch-protocol";

export function watchQuestion(question: AgentPromptQuestion): WatchQuestion {
  const { id, header, options, multiSelect, maxChoices } = question;
  const detail = promptQuestionDetail(question, () => "")?.trim();
  return {
    id,
    header: question.question.startsWith(header) ? "" : (watchText(header, 80) ?? ""),
    question: watchText([question.question, detail].filter(Boolean).join("\n")) ?? header,
    options: (options ?? []).map((option) => option.label).slice(0, 8),
    multiSelect: multiSelect === true && maxChoices !== 1,
  };
}
