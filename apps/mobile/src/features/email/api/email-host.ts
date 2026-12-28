import type { AttachmentSummary, EmailAttachmentInput } from "@openbot/contracts/ipc";
import { type EmailHostCalls, emailHostCalls } from "@openbot/team-client/email-host-calls";
import type { RemoteFileUpload, RemoteLargeDownload } from "@openbot/team-client/remote-peer";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";

interface EmailFileCalls {
  attachment: (input: EmailAttachmentInput, download?: RemoteLargeDownload) => Promise<RemoteFileUpload>;
  addFile: (file: RemoteFileUpload) => Promise<AttachmentSummary>;
  discardFile: (id: string) => Promise<void>;
}

export interface MobileEmailHost extends EmailHostCalls, EmailFileCalls {}

export interface EmailHostTransport extends EmailFileCalls {
  request: TeamApiRequest;
}

export function createEmailHost({ request, attachment, addFile, discardFile }: EmailHostTransport): MobileEmailHost {
  return { ...emailHostCalls(request), attachment, addFile, discardFile };
}
