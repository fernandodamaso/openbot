import {
  EMAIL_LIMITS,
  EMAIL_MICROSOFT_SIGN_IN,
  EMAIL_SECURITY,
  type EmailAccountRefusal,
  type EmailDetectResult,
  type EmailSecurity,
  isEmailAddress,
} from "@openbot/contracts/ipc";
import {
  DEFAULT_IMAP_DRAFT,
  DEFAULT_SMTP_DRAFT,
  type EmailServerDraft,
  emailServerDraft,
  emailServerOf,
} from "@openbot/team-client/email-server-draft";
import { Button, ChevronDown, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { emailConnectErrorKey } from "@openbot/user-errors/email";
import { createEffect, createSignal, createStore, createUniqueId, Show, untrack } from "solid-js";
import { createMicrosoftSignIn, MicrosoftPasswordRow, MicrosoftPasteAddress } from "./EmailMicrosoftSignIn";
import type { EmailConnectDraft, EmailModel } from "./email-model";

interface ConnectDraft {
  address: string;
  password: string;
  username: string;
  imap: EmailServerDraft;
  smtp: EmailServerDraft;
}

const SECURITY_OPTIONS: EmailSecurity[] = [...EMAIL_SECURITY];

function sameServer(left: EmailServerDraft, right: EmailServerDraft): boolean {
  return left.host.trim() === right.host && left.port === right.port && left.security === right.security;
}

function SecuritySelect(props: {
  value: EmailSecurity;
  onChange: (value: EmailSecurity) => void;
  mount: HTMLElement | undefined;
}) {
  const { t } = useText();
  const labelId = `email-security-${createUniqueId()}`;
  const text = (value: EmailSecurity) => (value === "tls" ? t("email.connect.tls") : t("email.connect.starttls"));
  return (
    <div class="email-connect-field" data-security="">
      <span id={labelId}>{t("email.connect.security")}</span>
      <Select<EmailSecurity>
        options={SECURITY_OPTIONS}
        value={props.value}
        onChange={(next) => {
          if (next && next !== props.value) props.onChange(next);
        }}
        itemComponent={(item) => <SelectItem item={item.item}>{text(item.item.rawValue)}</SelectItem>}
      >
        <SelectTrigger size="sm" class="email-connect-select" aria-labelledby={labelId}>
          <SelectValue<EmailSecurity>>{() => text(props.value)}</SelectValue>
        </SelectTrigger>
        <SelectContent mount={props.mount} />
      </Select>
    </div>
  );
}

function ServerFields(props: {
  label: string;
  value: EmailServerDraft;
  disabled: boolean;
  onChange: (change: Partial<EmailServerDraft>) => void;
  mount: HTMLElement | undefined;
}) {
  const { t } = useText();
  return (
    <>
      <label class="email-connect-field">
        <span>{props.label}</span>
        <Input
          autocomplete="off"
          spellcheck={false}
          maxlength={EMAIL_LIMITS.host}
          value={props.value.host}
          readonly={props.disabled}
          onValueChange={(host) => props.onChange({ host })}
        />
      </label>
      <label class="email-connect-field" data-port="">
        <span>{t("email.connect.port")}</span>
        <Input
          inputmode="numeric"
          autocomplete="off"
          maxlength={5}
          value={props.value.port}
          readonly={props.disabled}
          onValueChange={(port) => props.onChange({ port })}
        />
      </label>
      <SecuritySelect
        value={props.value.security}
        onChange={(security) => props.onChange({ security })}
        mount={props.mount}
      />
    </>
  );
}

export function ConnectAccount(props: {
  model: EmailModel;
  title: string;
  onDone?: () => void;
  onCancel?: () => void;
  menuMount?: HTMLElement | undefined;
}) {
  const { t } = useText();
  const errorId = `email-connect-error-${createUniqueId()}`;
  const model = untrack(() => props.model);
  const kept = untrack(() => model.connectDraft());
  const [draft, setDraft] = createStore<ConnectDraft>({
    address: kept?.address ?? "",
    password: "",
    username: kept?.username ?? "",
    imap: { ...(kept?.imap ?? DEFAULT_IMAP_DRAFT) },
    smtp: { ...(kept?.smtp ?? DEFAULT_SMTP_DRAFT) },
  });
  const [detected, setDetected] = createSignal<EmailDetectResult | null>(kept?.detected ?? null);
  const [detectedFor, setDetectedFor] = createSignal(kept?.detectedFor ?? "");
  const [detecting, setDetecting] = createSignal(false);
  const [servers, setServers] = createSignal(kept?.servers ?? false);
  const [checking, setChecking] = createSignal(false);
  const [error, setError] = createSignal<EmailAccountRefusal | null>(null);

  let submitButton: HTMLButtonElement | undefined;
  let focusPassword = false;

  const address = () => draft.address.trim();
  const addressErrorId = () => (error()?.error === "duplicate" ? errorId : undefined);
  const errorMessage = () => {
    const refusal = error();
    if (refusal === null) return "";
    return refusal.error === "duplicate"
      ? t("email.connect.taken", { address: address() })
      : t(emailConnectErrorKey(refusal));
  };
  const ready = () => detectedFor() !== "" && detectedFor() === address() && !detecting();
  const oauthOnly = () => ready() && detected()?.auth === "oauth-only";
  const microsoft = () => oauthOnly() && detected()?.signIn === EMAIL_MICROSOFT_SIGN_IN;
  const appPassword = () => ready() && detected()?.auth === "app-password";
  const imap = () => emailServerOf(draft.imap);
  const smtp = () => emailServerOf(draft.smtp);
  const signIn = createMicrosoftSignIn({
    model: () => props.model,
    address,
    onDone: () => {
      model.keepConnectDraft(null);
      props.onDone?.();
    },
  });
  const canConnect = () =>
    microsoft() ||
    (ready() && !oauthOnly() && draft.password !== "" && imap() !== null && smtp() !== null && !checking());
  const problem = () => errorMessage() || (microsoft() ? signIn.error() : "");
  const found = () => {
    const result = detected();
    return result !== null && result.imap !== null && result.smtp !== null;
  };

  const canDetectAgain = () => {
    const result = detected();
    return (
      (!result?.imap || !result.smtp) &&
      sameServer(draft.imap, DEFAULT_IMAP_DRAFT) &&
      sameServer(draft.smtp, DEFAULT_SMTP_DRAFT)
    );
  };

  createEffect(
    (): EmailConnectDraft => {
      const settled = !detecting() && !canDetectAgain();
      return {
        address: draft.address,
        username: draft.username,
        imap: { ...draft.imap },
        smtp: { ...draft.smtp },
        detected: settled ? detected() : null,
        detectedFor: settled ? detectedFor() : "",
        servers: servers(),
      };
    },
    (next) => model.keepConnectDraft(next),
  );

  const detect = async () => {
    const typed = address();
    if (!isEmailAddress(typed) || typed === detectedFor()) return;
    setDetectedFor(typed);
    setDetecting(true);
    setError(null);
    const result = await props.model.detect(typed);
    if (detectedFor() !== typed) return;
    setDetecting(false);
    setDetected(result);
    setDraft((current) => {
      current.imap = result?.imap ? emailServerDraft(result.imap) : { ...DEFAULT_IMAP_DRAFT };
      current.smtp = result?.smtp ? emailServerDraft(result.smtp) : { ...DEFAULT_SMTP_DRAFT };
    });
    if (!result?.imap || !result.smtp) setServers(true);
  };

  const connect = async () => {
    if (microsoft()) {
      if (!signIn.signingIn()) await signIn.start();
      return;
    }
    const imapServer = imap();
    const smtpServer = smtp();
    if (!canConnect() || imapServer === null || smtpServer === null) return;
    setChecking(true);
    setError(null);
    const typed = address();
    const refusal = await props.model.addAccount({
      address: typed,
      name: "",
      username: draft.username.trim() || typed,
      password: draft.password,
      imap: imapServer,
      smtp: smtpServer,
    });
    setChecking(false);
    if (refusal === null) {
      model.keepConnectDraft(null);
      props.onDone?.();
      return;
    }
    setError(refusal);
  };

  return (
    <div class="email-connect">
      <h3>{props.title}</h3>
      <p>{t("email.connect.body")}</p>
      <form
        class="email-connect-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready()) void connect();
          else {
            focusPassword = true;
            void detect();
          }
        }}
      >
        <label class="email-connect-field">
          <span>{t("email.connect.address")}</span>
          <Input
            type="email"
            required
            autocomplete="off"
            spellcheck={false}
            maxlength={EMAIL_LIMITS.address}
            placeholder={t("email.connect.addressPlaceholder")}
            value={draft.address}
            readonly={checking() || signIn.signingIn()}
            invalid={Boolean(addressErrorId())}
            aria-describedby={addressErrorId()}
            onValueChange={(value) => {
              setDraft((current) => {
                current.address = value;
              });
              setError(null);
              signIn.clearError();
            }}
            onBlur={(event: FocusEvent) => {
              if (event.relatedTarget !== submitButton) void detect();
            }}
          />
        </label>
        <Show when={ready() && !oauthOnly() && !found()}>
          <p class="email-connect-hint">{t("email.connect.notFound")}</p>
        </Show>
        <Show when={oauthOnly() && !microsoft()}>
          <p class="email-connect-error" role="alert">
            {t("error.email.oauthOnly")}
          </p>
        </Show>
        <Show when={microsoft()}>
          <MicrosoftPasswordRow signIn={signIn} />
        </Show>
        <Show when={ready() && !oauthOnly()}>
          <label class="email-connect-field">
            <span>{appPassword() ? t("email.connect.appPassword") : t("email.connect.password")}</span>
            <Input
              ref={(element: HTMLInputElement) => {
                if (focusPassword) queueMicrotask(() => element.focus());
                focusPassword = false;
              }}
              type="password"
              autocomplete="off"
              maxlength={EMAIL_LIMITS.password}
              value={draft.password}
              readonly={checking()}
              onValueChange={(value) => {
                setDraft((current) => {
                  current.password = value;
                });
                setError(null);
              }}
            />
          </label>
          <div class="email-connect-extras">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              class="email-advanced"
              aria-expanded={servers() ? "true" : "false"}
              onClick={() => setServers(!servers())}
            >
              <ChevronDown aria-hidden="true" />
              {t("email.connect.servers")}
            </Button>
            <Show when={appPassword() ? detected()?.helpUrl : null}>
              {(url) => (
                <Button
                  type="button"
                  variant="link"
                  class="email-connect-link"
                  onClick={() => props.model.openUrl(url())}
                >
                  {t("email.connect.appPasswordLink")}
                </Button>
              )}
            </Show>
          </div>
          <div class="email-collapse" data-open={servers() ? "" : undefined} inert={!servers()}>
            <div class="email-servers">
              <label class="email-connect-field" data-wide="">
                <span>{t("email.connect.username")}</span>
                <Input
                  autocomplete="off"
                  spellcheck={false}
                  maxlength={EMAIL_LIMITS.username}
                  placeholder={address()}
                  value={draft.username}
                  readonly={checking()}
                  onValueChange={(value) =>
                    setDraft((current) => {
                      current.username = value;
                    })
                  }
                />
              </label>
              <ServerFields
                label={t("email.connect.imapHost")}
                value={draft.imap}
                disabled={checking()}
                mount={props.menuMount}
                onChange={(change) =>
                  setDraft((current) => {
                    Object.assign(current.imap, change);
                  })
                }
              />
              <ServerFields
                label={t("email.connect.smtpHost")}
                value={draft.smtp}
                disabled={checking()}
                mount={props.menuMount}
                onChange={(change) =>
                  setDraft((current) => {
                    Object.assign(current.smtp, change);
                  })
                }
              />
            </div>
          </div>
        </Show>
        <Show when={problem()}>
          <p id={errorId} class="email-connect-error" role="alert">
            {problem()}
          </p>
        </Show>
        <Show
          when={signIn.signingIn()}
          fallback={
            <>
              <Button
                ref={(element: HTMLButtonElement) => {
                  submitButton = element;
                }}
                type="submit"
                disabled={ready() ? !canConnect() : !isEmailAddress(address())}
                loading={checking() || detecting()}
              >
                {checking()
                  ? t("email.connect.checking")
                  : ready()
                    ? t("email.connect.submit")
                    : t("email.connect.continue")}
              </Button>
              <Show when={props.onCancel}>
                <Button type="button" variant="ghost" disabled={checking()} onClick={() => props.onCancel?.()}>
                  {t("email.connect.cancel")}
                </Button>
              </Show>
            </>
          }
        >
          <Button type="button" variant="outline" onClick={signIn.cancel}>
            {t("email.connect.cancel")}
          </Button>
        </Show>
      </form>
      <MicrosoftPasteAddress signIn={signIn} />
    </div>
  );
}
