import {
  type EmailAccountInput,
  type EmailAccountPatch,
  isEmailAccountInput,
  isEmailAccountPatch,
  isEmailAccountRef,
  isEmailAttachmentInput,
  isEmailChange,
  isEmailDetectInput,
  isEmailDraftInput,
  isEmailDraftRef,
  isEmailEnhanceInput,
  isEmailListInput,
  isEmailLocateInput,
  isEmailMessageLinkInput,
  isEmailPictureRef,
  isEmailPictureUpload,
  isEmailSendInput,
  isEmailSettings,
  isEmailSignatureCardInput,
  isEmailSignatureDefault,
  isEmailSignatureInput,
  isEmailSignInInput,
  isEmailSignInPasteInput,
  isEmailSuggestInput,
  isEmailTemplateInput,
  isEmailTemplateRef,
  isEmailThreadInput,
} from "@openbot/contracts/ipc";
import { registerSecretValue } from "@openbot/logging";
import { guardedPayload } from "./validation";

export const parseEmailSettings = guardedPayload(isEmailSettings, "Invalid email settings.");
export const parseEmailDetect = guardedPayload(isEmailDetectInput, "Invalid email detect request.");

export function parseEmailAccountInput(value: unknown): EmailAccountInput {
  if (!isEmailAccountInput(value)) throw new Error("Invalid email account.");
  registerSecretValue(value.password, { allowShort: true });
  return value;
}

export function parseEmailAccountPatch(value: unknown): EmailAccountPatch {
  if (!isEmailAccountPatch(value)) throw new Error("Invalid email account change.");
  if (value.password !== undefined) registerSecretValue(value.password, { allowShort: true });
  return value;
}

export const parseEmailSignIn = guardedPayload(isEmailSignInInput, "Invalid email sign-in request.");
export const parseEmailSignInPaste = guardedPayload(isEmailSignInPasteInput, "Invalid email sign-in address.");
export const parseEmailAccountRef = guardedPayload(isEmailAccountRef, "Invalid email account request.");
export const parseEmailList = guardedPayload(isEmailListInput, "Invalid email list request.");
export const parseEmailThread = guardedPayload(isEmailThreadInput, "Invalid email thread request.");
export const parseEmailChange = guardedPayload(isEmailChange, "Invalid email change.");
export const parseEmailSend = guardedPayload(isEmailSendInput, "Invalid email message.");
export const parseEmailDraft = guardedPayload(isEmailDraftInput, "Invalid email draft.");
export const parseEmailDraftRef = guardedPayload(isEmailDraftRef, "Invalid email draft.");
export const parseEmailEnhance = guardedPayload(isEmailEnhanceInput, "Invalid email dictation.");
export const parseEmailTemplateInput = guardedPayload(isEmailTemplateInput, "Invalid email template.");
export const parseEmailTemplateRef = guardedPayload(isEmailTemplateRef, "Invalid email template request.");
export const parseEmailSignatureInput = guardedPayload(isEmailSignatureInput, "Invalid email signature.");
export const parseEmailSignatureCardInput = guardedPayload(isEmailSignatureCardInput, "Invalid email signature.");
export const parseEmailSignatureDefault = guardedPayload(isEmailSignatureDefault, "Invalid email signature default.");
export const parseEmailPictureUpload = guardedPayload(isEmailPictureUpload, "Invalid email picture.");
export const parseEmailPictureRef = guardedPayload(isEmailPictureRef, "Invalid email picture request.");
export const parseEmailSuggest = guardedPayload(isEmailSuggestInput, "Invalid email reply request.");
export const parseEmailMessageLink = guardedPayload(isEmailMessageLinkInput, "Invalid email link request.");
export const parseEmailLocate = guardedPayload(isEmailLocateInput, "Invalid email link.");
export const parseEmailAttachment = guardedPayload(isEmailAttachmentInput, "Invalid email attachment request.");
