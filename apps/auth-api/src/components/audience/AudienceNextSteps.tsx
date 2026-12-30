import { ProviderLogo } from "@openbot/brand";
import { createUniqueId, For, onSettled, Show } from "solid-js";
import { AUDIENCE_PROVIDERS, AUDIENCE_TEXT } from "../../lib/audience-pages";
import { EXTERNAL_LINK_REL, OPENBOT_DOWNLOAD_PAGE_LINKS } from "../../lib/landing-links";
import { LandingIcon } from "../landing/LandingIcon";
import type { AudienceDownload } from "./AudienceDownload";
import { AudienceInstaller } from "./AudienceInstaller";
import "./AudienceNextSteps.css";

export function AudienceNextSteps(props: { download: AudienceDownload; onBack: () => void }) {
  const headingId = createUniqueId();
  const text = AUDIENCE_TEXT.next;
  let heading: HTMLHeadingElement | undefined;

  onSettled(() => {
    heading?.focus({ preventScroll: true });
  });

  return (
    <section class="audience-next" aria-labelledby={headingId}>
      <header class="audience-next-header">
        <h1 ref={heading} id={headingId} tabindex="-1">
          {text.heading}
        </h1>
        <p>
          {text.retryNote}{" "}
          <a href={props.download.href} data-download-retry="true">
            {text.retry}
          </a>
        </p>
      </header>

      <ol class="audience-next-steps">
        <li class="audience-next-step" data-step="install">
          <div class="audience-next-picture" aria-hidden="true">
            <AudienceInstaller platform={props.download.platform} />
          </div>
          <div class="audience-next-copy">
            <StepTitle number={1} text={text.steps[0]} />
            <p>
              {text.installer[props.download.platform].note}
              <Show when={props.download.platform === "linux"}>
                {" "}
                <a href={OPENBOT_DOWNLOAD_PAGE_LINKS.linux} target="_blank" rel={EXTERNAL_LINK_REL}>
                  {text.installer.linux.guide}
                </a>
              </Show>
            </p>
          </div>
        </li>
        <li class="audience-next-step" data-step="plan">
          <div class="audience-next-picture" aria-hidden="true">
            <div class="audience-next-plans">
              <For each={AUDIENCE_PROVIDERS}>
                {({ provider }) => (
                  <span data-provider={provider}>
                    <ProviderLogo provider={provider} />
                  </span>
                )}
              </For>
            </div>
          </div>
          <div class="audience-next-copy">
            <StepTitle number={2} text={text.steps[1]} />
            <p>{text.planNote}</p>
          </div>
        </li>
        <li class="audience-next-step" data-step="message">
          <div class="audience-next-picture" aria-hidden="true">
            <div class="audience-next-chat">
              <div class="audience-next-composer">
                <span class="audience-next-caret" />
                {text.picture.message}
                <span class="audience-next-send">
                  <LandingIcon name="arrow-right" />
                </span>
              </div>
            </div>
          </div>
          <div class="audience-next-copy">
            <StepTitle number={3} text={text.steps[2]} />
            <p>{text.messageNote}</p>
          </div>
        </li>
      </ol>

      <button type="button" class="audience-next-back" onClick={() => props.onBack()}>
        <LandingIcon name="chevron-down" />
        {text.back}
      </button>
    </section>
  );
}

function StepTitle(props: { number: number; text: string }) {
  return (
    <h2 class="audience-next-title">
      <span class="audience-next-number">{props.number}</span>
      {props.text}
    </h2>
  );
}
