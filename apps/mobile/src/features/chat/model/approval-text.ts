import { skillEditsApproval } from "@openbot/team-client/skill-edits-approval";
import { workflowChangeApproval } from "@openbot/team-client/workflow-change-approval";
import type { PendingApproval } from "@/features/workspace/model/pending-approvals";
import type { MobileText } from "@/shared/lib/text";

export function approvalTitle(approval: PendingApproval, t: MobileText["t"]): string {
  const edits = skillEditsApproval(approval);
  if (edits)
    return edits.replaceWith === null
      ? t("mobile.chat.approval.skill.removeTitle", { skill: edits.skill })
      : t("mobile.chat.approval.skill.replaceTitle", { skill: edits.skill, version: edits.replaceWith });
  const workflow = workflowChangeApproval(approval);
  if (workflow)
    return workflow.creates
      ? t("mobile.chat.approval.workflow.createTitle", { title: workflow.title })
      : t("mobile.chat.approval.workflow.changeTitle", { title: workflow.title });
  if (approval.kind === "command") return t("mobile.chat.approval.title.command");
  if (approval.kind === "file-change") return t("mobile.chat.approval.title.fileChange");
  return t("mobile.chat.approval.title.permissions");
}
