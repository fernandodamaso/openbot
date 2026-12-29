import type { EmailOverview } from "./ipc-email";

export const WORKFLOW_EMAIL_FILES = ["any", "only"] as const;
export type WorkflowEmailFiles = (typeof WORKFLOW_EMAIL_FILES)[number];

export const WORKFLOW_EMAIL_ACTIONS = ["reply", "send"] as const;
export type WorkflowEmailAction = (typeof WORKFLOW_EMAIL_ACTIONS)[number];

export const WORKFLOW_EMAIL_MODES = ["send", "draft"] as const;
export type WorkflowEmailMode = (typeof WORKFLOW_EMAIL_MODES)[number];

export const WORKFLOW_EMAIL_TRIGGER_MAILBOX = "trigger";

export const WORKFLOW_EMAIL_FORMAT = 5;

export const WORKFLOW_EMAIL_FILTER_LIMIT = 200;
export const WORKFLOW_EMAIL_BODY_LIMIT = 20_000;

export interface WorkflowEmailFolders {
  accountId: string;
  address: string;
  folders: { path: string; name: string }[];
}

export function workflowEmailFolders({
  accounts,
  folders,
  rules,
  domainRules = [],
}: EmailOverview): WorkflowEmailFolders[] {
  return accounts.map((account) => {
    const watched = new Set(
      [...rules, ...domainRules].filter((rule) => rule.accountId === account.id).map((rule) => rule.folderPath),
    );
    return {
      accountId: account.id,
      address: account.address,
      folders: folders
        .filter(
          (folder) =>
            folder.accountId === account.id &&
            folder.selectable &&
            (folder.role === "inbox" || folder.path.toUpperCase() === "INBOX" || watched.has(folder.path)),
        )
        .map((folder) => ({ path: folder.path, name: folder.name })),
    };
  });
}
