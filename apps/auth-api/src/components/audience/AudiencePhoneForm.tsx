import { normalizeEmailAddress } from "@openbot/contracts/validation";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, onSettled, Show } from "solid-js";
import { campaignTags, type FormResult, landingAnalytics } from "../../lib/analytics";
import { AUDIENCE_TEXT } from "../../lib/audience-pages";
import type { AudienceSlug } from "../../lib/audience-paths";
import { LandingIcon } from "../landing/LandingIcon";
import "./AudiencePhoneForm.css";

type PhoneFormStatus = "idle" | "sending" | "sent" | "invalid" | "rateLimited" | "failed";

const SEND_TIMEOUT_MS = 30_000;

const STATUS_BY_RESPONSE = new Map<number, PhoneFormStatus>([
  [204, "sent"],
  [400, "invalid"],
  [429, "rateLimited"],
]);

function analyticsResult(status: PhoneFormStatus): FormResult {
  if (status === "sent") return "succeeded";
  return status === "rateLimited" ? "rate_limited" : "failed";
}

async function requestComputerLink(audience: AudienceSlug, email: string): Promise<PhoneFormStatus> {
  const utm = Object.fromEntries(campaignTags(window.location.href).map((tag) => [tag.field, tag.value]));
  const response = await fetch("/v1/computer-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, audience, utm }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  }).catch(() => null);
  return (response && STATUS_BY_RESPONSE.get(response.status)) ?? "failed";
}

export function AudiencePhoneForm(props: { slug: AudienceSlug }) {
  const id = createUniqueId();
  const [status, setStatus] = createSignal<PhoneFormStatus>("idle");
  const [ready, setReady] = createSignal(false);
  const [sentTo, setSentTo] = createSignal("");
  let input: HTMLInputElement | undefined;

  const error = () => {
    const current = status();
    return current === "invalid" || current === "rateLimited" || current === "failed"
      ? AUDIENCE_TEXT.phone[current]
      : "";
  };

  onSettled(() => {
    setReady(true);
  });

  const submit: JSX.EventHandler<HTMLFormElement, SubmitEvent> = async (event) => {
    event.preventDefault();
    if (status() === "sending" || !input) return;
    const email = normalizeEmailAddress(input.value);
    if (!email) {
      setStatus("invalid");
      input.focus();
      return;
    }
    setStatus("sending");
    const result = await requestComputerLink(props.slug, email);
    landingAnalytics.trackComputerLinkRequested(analyticsResult(result));
    if (result === "sent") setSentTo(email);
    setStatus(result);
    if (result === "invalid") input.focus();
  };

  function startAgain(): void {
    setStatus("idle");
    queueMicrotask(() => input?.focus());
  }

  return (
    <section class="audience-phone" aria-labelledby={`${id}-heading`}>
      <Show
        when={status() !== "sent"}
        fallback={<SentNotice email={sentTo()} headingId={`${id}-heading`} onAgain={startAgain} />}
      >
        <h2 id={`${id}-heading`}>{AUDIENCE_TEXT.phone.heading}</h2>
        <p class="audience-phone-text">{AUDIENCE_TEXT.phone.text}</p>
        <form class="audience-phone-form" method="post" novalidate onSubmit={submit}>
          <label for={`${id}-email`}>{AUDIENCE_TEXT.phone.label}</label>
          <input
            ref={input}
            id={`${id}-email`}
            name="email"
            type="email"
            autocomplete="email"
            inputmode="email"
            enterkeyhint="send"
            autocapitalize="none"
            spellcheck={false}
            required
            placeholder={AUDIENCE_TEXT.phone.placeholder}
            aria-invalid={status() === "invalid" ? "true" : undefined}
            aria-describedby={error() ? `${id}-error` : undefined}
            onInput={() => {
              if (error()) setStatus("idle");
            }}
          />
          <p id={`${id}-error`} class="audience-phone-error" role="alert">
            {error()}
          </p>
          <button
            type="submit"
            class="landing-button landing-button-primary landing-button-lg"
            disabled={!ready()}
            aria-disabled={status() === "sending" ? "true" : undefined}
          >
            {status() === "sending" ? AUDIENCE_TEXT.phone.sending : AUDIENCE_TEXT.phone.submit}
          </button>
        </form>
      </Show>
    </section>
  );
}

function SentNotice(props: { email: string; headingId: string; onAgain: () => void }) {
  let heading: HTMLHeadingElement | undefined;
  onSettled(() => heading?.focus());

  return (
    <div class="audience-phone-sent">
      <span class="audience-phone-mark">
        <LandingIcon name="check" />
      </span>
      <h2 ref={heading} id={props.headingId} tabindex="-1">
        {AUDIENCE_TEXT.phone.sent}
      </h2>
      <p class="audience-phone-text">
        {AUDIENCE_TEXT.phone.sentTo} <strong>{props.email}</strong>
      </p>
      <button type="button" class="audience-phone-again" onClick={() => props.onAgain()}>
        {AUDIENCE_TEXT.phone.again}
      </button>
    </div>
  );
}
