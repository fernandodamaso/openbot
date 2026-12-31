import type { WorkflowNodeKind } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  Bot,
  File,
  Image,
  MessageSquareText,
  Send,
  Shapes,
  Sparkles,
  Split,
  StickyNote,
  Type,
  UserCheck,
  Zap,
} from "@openbot/ui";
import type { JSX } from "@solidjs/web";

export const KIND_LABEL = {
  trigger: "workflow.trigger.title",
  prompt: "workflow.prompt.title",
  asset: "workflow.asset.title",
  llm: "workflow.llm.title",
  agent: "workflow.agent.title",
  image: "workflow.image.title",
  condition: "workflow.condition.title",
  approval: "workflow.approval.title",
  output: "workflow.output.title",
  text: "workflow.text.title",
  note: "workflow.canvas.kind.note",
  shape: "workflow.shape.title",
} satisfies Record<WorkflowNodeKind, AppTextKey>;

export const KIND_ICON = {
  trigger: () => <Zap />,
  prompt: () => <MessageSquareText />,
  asset: () => <File />,
  llm: () => <Sparkles />,
  agent: () => <Bot />,
  image: () => <Image />,
  condition: () => <Split />,
  approval: () => <UserCheck />,
  output: () => <Send />,
  text: () => <Type />,
  note: () => <StickyNote />,
  shape: () => <Shapes />,
} satisfies Record<WorkflowNodeKind, () => JSX.Element>;
