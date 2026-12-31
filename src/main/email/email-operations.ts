import type {
  EmailAccountInput,
  EmailAccountPatch,
  EmailAccountRef,
  EmailAccountResult,
  EmailApplyResult,
  EmailAttachmentInput,
  EmailChange,
  EmailDetectInput,
  EmailDetectResult,
  EmailDraftInput,
  EmailDraftRef,
  EmailDraftResult,
  EmailEnhanceInput,
  EmailEnhanceResult,
  EmailListInput,
  EmailListPage,
  EmailLocateInput,
  EmailLocateResult,
  EmailMessageLinkInput,
  EmailMessageLinkResult,
  EmailMessageRef,
  EmailOverview,
  EmailPictureData,
  EmailPictureResult,
  EmailPictureUpload,
  EmailSaveResult,
  EmailSendInput,
  EmailSendResult,
  EmailSentFromResult,
  EmailSettings,
  EmailSignatureCardInput,
  EmailSignatureCardList,
  EmailSignatureDefault,
  EmailSignatureInput,
  EmailSignatureResult,
  EmailSignInInput,
  EmailSignInResult,
  EmailSuggestInput,
  EmailSuggestResult,
  EmailSyncStatus,
  EmailTemplateInput,
  EmailTemplateLibrary,
  EmailTemplateRef,
  EmailTemplateResult,
  EmailThread,
  EmailThreadInput,
} from "@openbot/contracts/ipc";
import { EMAIL_ERROR_CODES } from "@openbot/contracts/ipc";
import type { FollowUpMailbox } from "@openbot/contracts/team-protocol/follow-ups-v1";
import { type Effect, Schema } from "effect";
import type { MailCheck } from "../../backend/follow-ups/sources";
import type { FollowUpMail } from "../../backend/follow-ups/store";
import type { SecretStorageCipher } from "../secret-storage-cipher";
import type { DictationGenerator } from "./email-dictation";
import type { MailFetch } from "./email-microsoft";
import type { EmailArrival } from "./email-watcher";

export class EmailError extends Schema.TaggedError<EmailError>()("EmailError", {
  code: Schema.Literals(EMAIL_ERROR_CODES),
  message: Schema.String,
  reason: Schema.optionalKey(Schema.String),
}) {}

export interface EmailOperations {
  settings(): Effect.Effect<EmailSettings, EmailError>;
  setSettings(input: EmailSettings): Effect.Effect<EmailSettings, EmailError>;
  overview(): Effect.Effect<EmailOverview, EmailError>;
  defaultAccountId(): string | null;
  detect(input: EmailDetectInput): Effect.Effect<EmailDetectResult, EmailError>;
  startSignIn(input: EmailSignInInput, redirectUrl?: string): Effect.Effect<EmailSignInFlow, EmailError>;
  addAccount(input: EmailAccountInput): Effect.Effect<EmailAccountResult, EmailError>;
  updateAccount(patch: EmailAccountPatch): Effect.Effect<EmailAccountResult, EmailError>;
  removeAccount(ref: EmailAccountRef): Effect.Effect<EmailApplyResult, EmailError>;
  list(input: EmailListInput): Effect.Effect<EmailListPage, EmailError>;
  thread(input: EmailThreadInput, requireReplies?: boolean): Effect.Effect<EmailThread, EmailError>;
  apply(change: EmailChange): Effect.Effect<EmailApplyResult, EmailError>;
  send(input: EmailSendInput): Effect.Effect<EmailSendResult, EmailError>;
  saveDraft(input: EmailDraftInput): Effect.Effect<EmailDraftResult, EmailError>;
  deleteDraft(input: EmailDraftRef): Effect.Effect<EmailSendResult, EmailError>;
  enhance(input: EmailEnhanceInput): Effect.Effect<EmailEnhanceResult, EmailError>;
  templates(): Effect.Effect<EmailTemplateLibrary, EmailError>;
  saveTemplate(input: EmailTemplateInput): Effect.Effect<EmailTemplateResult, EmailError>;
  removeTemplate(ref: EmailTemplateRef): Effect.Effect<EmailSaveResult, EmailError>;
  saveSignature(input: EmailSignatureInput): Effect.Effect<EmailSignatureResult, EmailError>;
  removeSignature(ref: EmailTemplateRef): Effect.Effect<EmailSaveResult, EmailError>;
  setDefaultSignature(input: EmailSignatureDefault): Effect.Effect<EmailSaveResult, EmailError>;
  signatureCards(): Effect.Effect<EmailSignatureCardList, EmailError>;
  saveSignatureCard(input: EmailSignatureCardInput): Effect.Effect<EmailSignatureResult, EmailError>;
  addPicture(upload: EmailPictureUpload): Effect.Effect<EmailPictureResult, EmailError>;
  picture(ref: EmailTemplateRef): Effect.Effect<EmailPictureData, EmailError>;
  suggest(input: EmailSuggestInput): Effect.Effect<EmailSuggestResult, EmailError>;
  attachment(input: EmailAttachmentInput): Effect.Effect<EmailFile, EmailError>;
  messageLink(input: EmailMessageLinkInput): Effect.Effect<EmailMessageLinkResult, EmailError>;
  locate(input: EmailLocateInput): Effect.Effect<EmailLocateResult, EmailError>;
  sentFrom(input: EmailLocateInput): Effect.Effect<EmailSentFromResult, EmailError>;
}

export interface EmailSignInFlow {
  pageUrl: string;
  result(): EmailSignInResult | null;
  receive(query: URLSearchParams): boolean;
  cancel: Effect.Effect<void>;
}

export interface EmailFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}

interface EmailDraftFile {
  path: string;
  name: string;
  mimeType: string;
  size: number;
}

interface EmailDraftFiles {
  read(id: string): Effect.Effect<EmailDraftFile | null, unknown>;
  discard(ids: readonly string[]): Effect.Effect<void>;
}

interface MicrosoftMailOptions {
  fetch: MailFetch;
  servers?: Pick<EmailDetectResult, "imap" | "smtp">;
}

export interface EmailServiceOptions {
  directory: string;
  cipher: SecretStorageCipher;
  onChanged: () => void;
  onTemplatesChanged: () => void;
  onMailboxRemoved?: (accountId: string | null) => void;
  onSyncChanged: (accounts: EmailSyncStatus[]) => void;
  generateText: DictationGenerator;
  drafts: EmailDraftFiles;
  agentIds?: () => readonly string[];
  microsoft?: MicrosoftMailOptions;
  sentRetryWaitsMs?: readonly number[];
}

export type EmailFiledSendResult = EmailSendResult & { sentCopy?: "missing" | "unconfirmed" };

export interface EmailArrivalListener {
  wants(accountId: string): boolean;
  arrived(arrivals: readonly EmailArrival[]): void;
}

export interface EmailArrivalMail {
  ref: EmailMessageRef;
  text: string;
  truncated: boolean;
}

export interface EmailArrivalDelivery {
  wanted(arrival: EmailArrival): boolean;
  deliver(arrival: EmailArrival, mail: EmailArrivalMail): Effect.Effect<void>;
}

export interface EmailWorkflowSend {
  accountId: string;
  reply: { ref: EmailMessageRef; subject: string; from: string } | null;
  to: string[];
  subject: string;
  text: string;
  draft: boolean;
  knownToRecipients: string;
}

export interface EmailConversationRefs {
  joined: EmailMessageRef[];
  unlisted: EmailMessageRef[];
  separate: EmailMessageRef[];
}

export type EmailWorkflowSendResult = EmailSendResult | { ok: false; heldForSecret: "draft-saved" | "draft-failed" };

export interface EmailService extends EmailOperations {
  followUpMailboxes(): FollowUpMailbox[] | null;
  checkFollowUp(ref: FollowUpMail, verifySender?: boolean): Effect.Effect<MailCheck, EmailError>;
  setArrivalListener(listener: EmailArrivalListener | null): void;
  receiveArrivals(arrivals: readonly EmailArrival[], delivery: EmailArrivalDelivery): Effect.Effect<void>;
  conversationRefs(
    input: Pick<EmailThreadInput, "accountId" | "refs">,
  ): Effect.Effect<EmailConversationRefs, EmailError>;
  sendFromWorkflow(input: EmailWorkflowSend): Effect.Effect<EmailWorkflowSendResult, EmailError>;
  sendAndFile(input: EmailSendInput): Effect.Effect<EmailFiledSendResult, EmailError>;
  sendsWithoutAsking(agentId: string): Effect.Effect<boolean, EmailError>;
  setSendsWithoutAsking(agentId: string, allowed: boolean): Effect.Effect<void, EmailError>;
  start(): void;
  dispose(): Promise<void>;
}
