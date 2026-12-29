import { writeFile } from "node:fs/promises";
import { basename } from "node:path";
import {
  decodeSignInRelayFlow,
  type EmailInlinePicture,
  type EmailSignInInput,
  type EmailSignInResult,
  emailInlinePictureType,
  isEmailPdf,
  LOCAL_SERVER_ID,
} from "@openbot/contracts/ipc";
import { EMAIL_DRAFTS_CAPABILITY, EMAIL_DRAFTS_ROUTES } from "@openbot/contracts/team-protocol/email-drafts-v1";
import {
  EMAIL_BCC_CAPABILITY,
  EMAIL_CAPABILITY,
  EMAIL_DOMAIN_RULES_CAPABILITY,
  EMAIL_FILES_CAPABILITY,
  EMAIL_LINK_ROUTES,
  EMAIL_LINKS_CAPABILITY,
  EMAIL_ROUTES,
  EMAIL_SENT_FROM_ROUTE,
  EMAIL_SIGN_IN_ROUTE,
  EMAIL_SIGNATURE_CARD_ROUTES,
  EMAIL_SIGNATURE_CARDS_CAPABILITY,
  EMAIL_SUGGEST_CAPABILITY,
  EMAIL_TEMPLATE_ROUTES,
  EMAIL_TEMPLATES_CAPABILITY,
} from "@openbot/contracts/team-protocol/email-v1";
import type { AppTranslate } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import {
  decodeRemoteEmailAccountResult,
  decodeRemoteEmailApplyResult,
  decodeRemoteEmailDetectResult,
  decodeRemoteEmailDraftResult,
  decodeRemoteEmailEnhanceResult,
  decodeRemoteEmailListPage,
  decodeRemoteEmailLocateResult,
  decodeRemoteEmailMessageLinkResult,
  decodeRemoteEmailOverview,
  decodeRemoteEmailPictureData,
  decodeRemoteEmailPictureResult,
  decodeRemoteEmailSaveResult,
  decodeRemoteEmailSendResult,
  decodeRemoteEmailSentFromResult,
  decodeRemoteEmailSettings,
  decodeRemoteEmailSignatureCardList,
  decodeRemoteEmailSignatureResult,
  decodeRemoteEmailSuggestResult,
  decodeRemoteEmailTemplateLibrary,
  decodeRemoteEmailTemplateResult,
  decodeRemoteEmailThread,
} from "@openbot/team-client/email-decoding";
import { Cause, Effect, Exit, Fiber } from "effect";
import type { BrowserWindow } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import { emailError } from "../email/email-errors";
import type { EmailOperations } from "../email/email-operations";
import { filePreviewPages } from "../file-preview-pages";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import { type SignInRelayClient, type SignInRelayRemote, signInRelayRemote } from "../sign-in-relay-client";
import type { SignInRelayHost } from "../sign-in-relay-host";
import { chooseSavePath } from "./attachment-handlers";
import type { IpcGroupHandlers } from "./define-ipc-group";
import {
  parseEmailAccountInput,
  parseEmailAccountPatch,
  parseEmailAccountRef,
  parseEmailAttachment,
  parseEmailChange,
  parseEmailDetect,
  parseEmailDraft,
  parseEmailDraftRef,
  parseEmailEnhance,
  parseEmailList,
  parseEmailLocate,
  parseEmailMessageLink,
  parseEmailPictureRef,
  parseEmailPictureUpload,
  parseEmailSend,
  parseEmailSettings,
  parseEmailSignatureCardInput,
  parseEmailSignatureDefault,
  parseEmailSignatureInput,
  parseEmailSignIn,
  parseEmailSignInPaste,
  parseEmailSuggest,
  parseEmailTemplateInput,
  parseEmailTemplateRef,
  parseEmailThread,
} from "./email-inputs";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

type EmailRemoteServers = Pick<RemoteServerManager, "supportsCapability" | "request" | "downloadEmailAttachment">;

async function previewPdf(download: Promise<{ name: string; bytes: Uint8Array }>): Promise<string | null> {
  const generation = filePreviewPages.generation;
  const { bytes, name } = await download;
  if (!isEmailPdf(bytes)) return null;
  return filePreviewPages.add("application/pdf", bytes, generation, undefined, name) ?? null;
}

function inlinePicture(bytes: Uint8Array): EmailInlinePicture {
  const type = emailInlinePictureType(bytes);
  if (!type) throw emailError("missing");
  return { type, data: Buffer.from(bytes).toString("base64") };
}

interface EmailIpcDependencies {
  email: EmailOperations;
  remoteServers: EmailRemoteServers;
  getMainWindow: () => BrowserWindow | null;
  translate: AppTranslate;
  relay: Pick<SignInRelayClient, "run" | "page" | "open" | "paste">;
  signIns: Pick<SignInRelayHost, "startEmail" | "status" | "complete" | "cancel">;
  signInRedirectUrl: string | undefined;
}

const THIS_COMPUTER = "this-computer";

interface SignInFailure {
  readonly cause: unknown;
}

export function emailIpcHandlers({
  email,
  remoteServers,
  getMainWindow,
  translate,
  relay,
  signIns,
  signInRedirectUrl,
}: EmailIpcDependencies): Pick<IpcGroupHandlers, "email"> {
  function requireEmail(
    serverId: string,
    capability: Parameters<EmailRemoteServers["supportsCapability"]>[1] = EMAIL_CAPABILITY,
  ) {
    if (!remoteServers.supportsCapability(serverId, capability))
      throw new Error(sourceText("error.email.serverTooOld"));
  }
  function remote<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    requireEmail(serverId);
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }
  function remoteTemplates<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    requireEmail(serverId, EMAIL_TEMPLATES_CAPABILITY);
    return remote(serverId, path, decoder, body);
  }
  function remoteCards<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    requireEmail(serverId, EMAIL_SIGNATURE_CARDS_CAPABILITY);
    return remote(serverId, path, decoder, body);
  }
  async function saveFile(file: { name: string; bytes: Uint8Array }): Promise<boolean> {
    const path = await chooseSavePath(getMainWindow(), translate, basename(file.name) || "attachment");
    if (!path) return false;
    await writeFile(path, file.bytes, { mode: 0o600 });
    return true;
  }
  function hasDrafts(serverId: string): boolean {
    return remoteServers.supportsCapability(serverId, EMAIL_DRAFTS_CAPABILITY);
  }
  const signingIn = new Map<string, Fiber.Fiber<EmailSignInResult, SignInFailure>>();
  const signInKey = (serverId: string, { address }: EmailSignInInput) => `email\n${serverId}\n${address.toLowerCase()}`;
  async function cancelSignIn(key: string): Promise<void> {
    const running = signingIn.get(key);
    signingIn.delete(key);
    if (running) await Effect.runPromise(Fiber.interrupt(running));
  }
  async function signIn(key: string, remote: SignInRelayRemote<SignInFailure>): Promise<EmailSignInResult> {
    await cancelSignIn(key);
    const running = Effect.runFork(Effect.map(relay.run(key, remote), ({ error }) => ({ error: error ?? null })));
    signingIn.set(key, running);
    const exit = await Effect.runPromise(Fiber.await(running));
    if (signingIn.get(key) === running) signingIn.delete(key);
    if (Exit.isSuccess(exit)) return exit.value;
    if (Cause.hasInterruptsOnly(exit.cause)) return { error: sourceText("error.mcp.relayEnded") };
    return runCauseEffect(Effect.failCause(exit.cause));
  }
  function localSignIn(input: EmailSignInInput): SignInRelayRemote<SignInFailure> {
    return {
      start: email.startSignIn(input, signInRedirectUrl).pipe(
        Effect.map((flow) => signIns.startEmail(THIS_COMPUTER, input.address, flow)),
        Effect.mapError((cause) => ({ cause })),
      ),
      status: (flowId) =>
        Effect.try({ try: () => signIns.status(THIS_COMPUTER, flowId), catch: (cause) => ({ cause }) }),
      complete: (flowId, query) => signIns.complete(THIS_COMPUTER, flowId, query),
      cancel: (flowId) => signIns.cancel(THIS_COMPUTER, flowId),
    };
  }
  return {
    email: {
      settings: scopedQueryHandler({
        local: () => Effect.runPromise(email.settings()),
        remote: (serverId) => remote(serverId, EMAIL_ROUTES.settings, decodeRemoteEmailSettings, {}),
      }),
      setSettings: scopedHandler(parseEmailSettings, {
        local: (input) => Effect.runPromise(email.setSettings(input)),
        remote: (input, serverId) => remote(serverId, EMAIL_ROUTES.setSettings, decodeRemoteEmailSettings, input),
      }),
      overview: scopedQueryHandler({
        local: () => Effect.runPromise(email.overview()),
        remote: (serverId) => remote(serverId, EMAIL_ROUTES.overview, decodeRemoteEmailOverview, {}),
      }),
      detect: scopedHandler(parseEmailDetect, {
        local: (input) => Effect.runPromise(email.detect(input)),
        remote: (input, serverId) => remote(serverId, EMAIL_ROUTES.detect, decodeRemoteEmailDetectResult, input),
      }),
      addAccount: scopedHandler(parseEmailAccountInput, {
        local: (input) => Effect.runPromise(email.addAccount(input)),
        remote: (input, serverId) => remote(serverId, EMAIL_ROUTES.addAccount, decodeRemoteEmailAccountResult, input),
      }),
      signIn: scopedHandler(parseEmailSignIn, {
        local: (input) => signIn(signInKey(LOCAL_SERVER_ID, input), localSignIn(input)),
        remote: (input, serverId) => {
          requireEmail(serverId);
          const post = <T>(path: string, decoder: ResponseDecoder<T>, body: unknown) =>
            remoteServers.request(serverId, path, decoder, { method: "POST", body });
          return signIn(
            signInKey(serverId, input),
            signInRelayRemote(post, post(EMAIL_SIGN_IN_ROUTE, decodeSignInRelayFlow, input)),
          );
        },
      }),
      signInPage: scopedHandler(parseEmailSignIn, {
        local: (input) => relay.page(signInKey(LOCAL_SERVER_ID, input)),
        remote: (input, serverId) => relay.page(signInKey(serverId, input)),
      }),
      openSignIn: scopedHandler(parseEmailSignIn, {
        local: (input) => relay.open(signInKey(LOCAL_SERVER_ID, input)),
        remote: (input, serverId) => relay.open(signInKey(serverId, input)),
      }),
      pasteSignIn: scopedHandler(parseEmailSignInPaste, {
        local: (input) => relay.paste(signInKey(LOCAL_SERVER_ID, input), input.callback),
        remote: (input, serverId) => relay.paste(signInKey(serverId, input), input.callback),
      }),
      cancelSignIn: scopedHandler(parseEmailSignIn, {
        local: (input) => cancelSignIn(signInKey(LOCAL_SERVER_ID, input)),
        remote: (input, serverId) => cancelSignIn(signInKey(serverId, input)),
      }),
      updateAccount: scopedHandler(parseEmailAccountPatch, {
        local: (patch) => Effect.runPromise(email.updateAccount(patch)),
        remote: (patch, serverId) =>
          remote(serverId, EMAIL_ROUTES.updateAccount, decodeRemoteEmailAccountResult, patch),
      }),
      removeAccount: scopedHandler(parseEmailAccountRef, {
        local: (ref) => Effect.runPromise(email.removeAccount(ref)),
        remote: (ref, serverId) => remote(serverId, EMAIL_ROUTES.removeAccount, decodeRemoteEmailApplyResult, ref),
      }),
      list: scopedHandler(parseEmailList, {
        local: (input) => Effect.runPromise(email.list(input)),
        remote: (input, serverId) => remote(serverId, EMAIL_ROUTES.list, decodeRemoteEmailListPage, input),
      }),
      thread: scopedHandler(parseEmailThread, {
        local: (input) => Effect.runPromise(email.thread(input)),
        remote: ({ drafts, ...input }, serverId) =>
          remote(
            serverId,
            EMAIL_ROUTES.thread,
            decodeRemoteEmailThread,
            drafts && hasDrafts(serverId) ? { ...input, drafts } : input,
          ),
      }),
      apply: scopedHandler(parseEmailChange, {
        local: (change) => Effect.runPromise(email.apply(change)),
        remote: (change, serverId) => {
          if (change.kind === "domain-rule-set") requireEmail(serverId, EMAIL_DOMAIN_RULES_CAPABILITY);
          return remote(serverId, EMAIL_ROUTES.apply, decodeRemoteEmailApplyResult, change);
        },
      }),
      send: scopedHandler(parseEmailSend, {
        local: (input) => Effect.runPromise(email.send(input)),
        remote: ({ draft, signature, ...input }, serverId) => {
          if (input.attachments?.length) requireEmail(serverId, EMAIL_FILES_CAPABILITY);
          if (input.template) requireEmail(serverId, EMAIL_TEMPLATES_CAPABILITY);
          if (input.bcc?.length) requireEmail(serverId, EMAIL_BCC_CAPABILITY);
          const signed =
            signature && remoteServers.supportsCapability(serverId, EMAIL_SIGNATURE_CARDS_CAPABILITY)
              ? { ...input, signature }
              : input;
          return remote(
            serverId,
            EMAIL_ROUTES.send,
            decodeRemoteEmailSendResult,
            draft && hasDrafts(serverId) ? { ...signed, draft } : signed,
          );
        },
      }),
      saveDraft: scopedHandler(parseEmailDraft, {
        local: (input) => Effect.runPromise(email.saveDraft(input)),
        remote: (input, serverId) => {
          requireEmail(serverId, EMAIL_DRAFTS_CAPABILITY);
          if (input.bcc?.length) requireEmail(serverId, EMAIL_BCC_CAPABILITY);
          return remote(serverId, EMAIL_DRAFTS_ROUTES.saveDraft, decodeRemoteEmailDraftResult, input);
        },
      }),
      deleteDraft: scopedHandler(parseEmailDraftRef, {
        local: (input) => Effect.runPromise(email.deleteDraft(input)),
        remote: (input, serverId) => {
          requireEmail(serverId, EMAIL_DRAFTS_CAPABILITY);
          return remote(serverId, EMAIL_DRAFTS_ROUTES.deleteDraft, decodeRemoteEmailSendResult, input);
        },
      }),
      enhance: scopedHandler(parseEmailEnhance, {
        local: (input) => Effect.runPromise(email.enhance(input)),
        remote: (input, serverId) => remote(serverId, EMAIL_ROUTES.enhance, decodeRemoteEmailEnhanceResult, input),
      }),
      templates: scopedQueryHandler({
        local: () => Effect.runPromise(email.templates()),
        remote: (serverId) =>
          remoteTemplates(serverId, EMAIL_TEMPLATE_ROUTES.templates, decodeRemoteEmailTemplateLibrary, {}),
      }),
      saveTemplate: scopedHandler(parseEmailTemplateInput, {
        local: (input) => Effect.runPromise(email.saveTemplate(input)),
        remote: (input, serverId) =>
          remoteTemplates(serverId, EMAIL_TEMPLATE_ROUTES.saveTemplate, decodeRemoteEmailTemplateResult, input),
      }),
      removeTemplate: scopedHandler(parseEmailTemplateRef, {
        local: (ref) => Effect.runPromise(email.removeTemplate(ref)),
        remote: (ref, serverId) =>
          remoteTemplates(serverId, EMAIL_TEMPLATE_ROUTES.removeTemplate, decodeRemoteEmailSaveResult, ref),
      }),
      saveSignature: scopedHandler(parseEmailSignatureInput, {
        local: (input) => Effect.runPromise(email.saveSignature(input)),
        remote: (input, serverId) =>
          remoteTemplates(serverId, EMAIL_TEMPLATE_ROUTES.saveSignature, decodeRemoteEmailSignatureResult, input),
      }),
      removeSignature: scopedHandler(parseEmailTemplateRef, {
        local: (ref) => Effect.runPromise(email.removeSignature(ref)),
        remote: (ref, serverId) =>
          remoteTemplates(serverId, EMAIL_TEMPLATE_ROUTES.removeSignature, decodeRemoteEmailSaveResult, ref),
      }),
      setDefaultSignature: scopedHandler(parseEmailSignatureDefault, {
        local: (input) => Effect.runPromise(email.setDefaultSignature(input)),
        remote: (input, serverId) =>
          remoteTemplates(serverId, EMAIL_TEMPLATE_ROUTES.setDefaultSignature, decodeRemoteEmailSaveResult, input),
      }),
      signatureCards: scopedQueryHandler({
        local: () => Effect.runPromise(email.signatureCards()),
        remote: (serverId) =>
          remoteCards(serverId, EMAIL_SIGNATURE_CARD_ROUTES.cards, decodeRemoteEmailSignatureCardList, {}),
      }),
      saveSignatureCard: scopedHandler(parseEmailSignatureCardInput, {
        local: (input) => Effect.runPromise(email.saveSignatureCard(input)),
        remote: (input, serverId) =>
          remoteCards(serverId, EMAIL_SIGNATURE_CARD_ROUTES.saveCard, decodeRemoteEmailSignatureResult, input),
      }),
      addPicture: scopedHandler(parseEmailPictureUpload, {
        local: (upload) => Effect.runPromise(email.addPicture(upload)),
        remote: (upload, serverId) =>
          remoteTemplates(serverId, EMAIL_TEMPLATE_ROUTES.addPicture, decodeRemoteEmailPictureResult, upload),
      }),
      picture: scopedHandler(parseEmailPictureRef, {
        local: (ref) => Effect.runPromise(email.picture(ref)),
        remote: (ref, serverId) =>
          remoteTemplates(serverId, EMAIL_TEMPLATE_ROUTES.picture, decodeRemoteEmailPictureData, ref),
      }),
      suggest: scopedHandler(parseEmailSuggest, {
        local: (input) => Effect.runPromise(email.suggest(input)),
        remote: (input, serverId) => {
          requireEmail(serverId, EMAIL_SUGGEST_CAPABILITY);
          return remote(serverId, EMAIL_ROUTES.suggest, decodeRemoteEmailSuggestResult, input);
        },
      }),
      messageLink: scopedHandler(parseEmailMessageLink, {
        local: (input) => Effect.runPromise(email.messageLink(input)),
        remote: (input, serverId) => {
          requireEmail(serverId, EMAIL_LINKS_CAPABILITY);
          return remote(serverId, EMAIL_LINK_ROUTES.messageLink, decodeRemoteEmailMessageLinkResult, input);
        },
      }),
      locate: scopedHandler(parseEmailLocate, {
        local: (input) => Effect.runPromise(email.locate(input)),
        remote: (input, serverId) => {
          requireEmail(serverId, EMAIL_LINKS_CAPABILITY);
          return remote(serverId, EMAIL_LINK_ROUTES.locate, decodeRemoteEmailLocateResult, input);
        },
      }),
      sentFrom: scopedHandler(parseEmailLocate, {
        local: (input) => Effect.runPromise(email.sentFrom(input)),
        remote: (input, serverId) => remote(serverId, EMAIL_SENT_FROM_ROUTE, decodeRemoteEmailSentFromResult, input),
      }),
      saveAttachment: scopedHandler(parseEmailAttachment, {
        local: async (input) => saveFile(await Effect.runPromise(email.attachment(input))),
        remote: async (input, serverId) => {
          requireEmail(serverId, EMAIL_FILES_CAPABILITY);
          return saveFile(await runCauseEffect(remoteServers.downloadEmailAttachment(input, serverId)));
        },
      }),
      previewPdf: scopedHandler(parseEmailAttachment, {
        local: (input) => previewPdf(Effect.runPromise(email.attachment(input))),
        remote: (input, serverId) => {
          requireEmail(serverId, EMAIL_FILES_CAPABILITY);
          return previewPdf(runCauseEffect(remoteServers.downloadEmailAttachment(input, serverId)));
        },
      }),
      inlinePicture: scopedHandler(parseEmailAttachment, {
        local: async (input) => inlinePicture((await Effect.runPromise(email.attachment(input))).bytes),
        remote: async (input, serverId) => {
          requireEmail(serverId, EMAIL_FILES_CAPABILITY);
          return inlinePicture((await runCauseEffect(remoteServers.downloadEmailAttachment(input, serverId))).bytes);
        },
      }),
    },
  };
}
