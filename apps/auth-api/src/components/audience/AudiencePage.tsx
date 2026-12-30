import { ProviderLogo } from "@openbot/brand";
import { createSignal, For, onSettled, Show } from "solid-js";
import { landingAnalytics } from "../../lib/analytics";
import {
  AUDIENCE_PROVIDERS,
  AUDIENCE_TEXT,
  type AudienceExample,
  type AudiencePageContent,
} from "../../lib/audience-pages";
import { audiencePath } from "../../lib/audience-paths";
import { GITHUB_STAR_COUNT } from "../../lib/github-stars";
import { LANDING_MULTIPLAYER_INVITED, LANDING_MULTIPLAYER_PEOPLE } from "../../lib/landing-content";
import { EXTERNAL_LINK_REL, OPENBOT_LINKS } from "../../lib/landing-links";
import { isMobileDevice } from "../../lib/mobile-apps";
import { beamPositionInside, latch } from "../landing/beamPlacement";
import { createLandingReveal } from "../landing/createLandingReveal";
import { LandingAppPreview } from "../landing/LandingAppPreview";
import { LandingBeam } from "../landing/LandingBeam";
import { LandingFace } from "../landing/LandingFace";
import { LandingFooter } from "../landing/LandingFooter";
import { LandingIcon } from "../landing/LandingIcon";
import { SiteHeader } from "../landing/SiteHeader";
import { ButtonLink } from "../ui/button";
import { AudienceClosing } from "./AudienceClosing";
import { AudienceControl } from "./AudienceControl";
import { type AudienceDownload, AudienceDownloadButton } from "./AudienceDownload";
import { AudienceNextSteps } from "./AudienceNextSteps";
import { AudiencePhoneForm } from "./AudiencePhoneForm";
import { AUDIENCE_PHONE_ID } from "./AudiencePhoneLink";
import { AudienceSteps } from "./AudienceSteps";
import { ExampleVisual } from "./ExampleVisual";
import "./AudiencePage.css";

const TRUST_PEOPLE = [...LANDING_MULTIPLAYER_PEOPLE, LANDING_MULTIPLAYER_INVITED];
const AUDIENCE_AFTER_DEMO_ID = "after-demo";

type Device = "phone" | "computer";

interface HeroProps {
  device: Device | undefined;
  beamSource: () => HTMLElement | undefined;
}

interface DownloadProps {
  last: AudienceDownload | undefined;
  onDownload: (download: AudienceDownload) => void;
}

export function AudiencePage(props: { page: AudiencePageContent }) {
  const [device, setDevice] = createSignal<Device>();
  const [download, setDownload] = createSignal<AudienceDownload>();
  const [last, setLast] = createSignal<AudienceDownload>();
  let headerDownload: HTMLElement | undefined;
  const guide = () => download() !== undefined;
  const headerPage = () => (guide() ? "content" : "landing");

  onSettled(() => landingAnalytics.start(document, window.location.hostname, audiencePath(props.page.slug)));
  onSettled(() => {
    setDevice(isMobileDevice(navigator) ? "phone" : "computer");
  });

  const show = (next: AudienceDownload | undefined) => {
    if (next) setLast(next);
    setDownload(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  return (
    <div class="landing-page audience-page" lang="en" data-audience={props.page.slug} data-device={device()}>
      <SiteHeader
        page={headerPage()}
        downloadRef={(element) => {
          headerDownload = element;
        }}
      />
      <main>
        <Show
          when={download()}
          fallback={
            <AudienceContent
              page={props.page}
              device={device()}
              beamSource={() => headerDownload}
              last={last()}
              onDownload={show}
            />
          }
        >
          {(started) => <AudienceNextSteps download={started()} onBack={() => show(undefined)} />}
        </Show>
      </main>
      <LandingFooter />
    </div>
  );
}

function AudienceContent(props: { page: AudiencePageContent } & HeroProps & DownloadProps) {
  return (
    <>
      <AudienceHero
        page={props.page}
        device={props.device}
        beamSource={props.beamSource}
        last={props.last}
        onDownload={props.onDownload}
      />
      <AudienceTrust />
      <AudienceExamples page={props.page} />
      <AudienceSteps page={props.page} />
      <AudienceControl approval={props.page.approval} />
      <AudienceFaq />
      <AudienceClosing page={props.page} last={props.last} onDownload={props.onDownload} />
    </>
  );
}

function AudienceHero(props: { page: AudiencePageContent } & HeroProps & DownloadProps) {
  const previewReady = latch();
  const beamImpact = latch();
  let copy: HTMLDivElement | undefined;
  let action: HTMLDivElement | undefined;
  let preview: HTMLElement | undefined;
  onSettled(() => {
    if (props.last) action?.querySelector("a")?.focus({ preventScroll: true });
  });

  return (
    <section class="audience-hero" aria-labelledby="audience-title">
      <Show when={props.device === "computer"}>
        <LandingBeam
          surface={() => preview}
          source={props.beamSource}
          avoid={() =>
            copy
              ? [
                  ...copy.querySelectorAll(
                    "h1 span span, .audience-intro span, .audience-hero-action, .audience-hero-contact",
                  ),
                ]
              : []
          }
          beamPosition={beamPositionInside(preview)}
          color={props.page.beam}
          tint={() => props.page.beam}
          start={previewReady.opened}
          onImpact={beamImpact.open}
        />
      </Show>
      <div ref={copy} class="audience-hero-copy">
        <h1 id="audience-title" class="landing-hero-line" style={{ "--landing-hero-line": 0 }}>
          <For each={props.page.heading.split("\n")}>
            {(line) => (
              <span>
                <span>{line}</span>{" "}
              </span>
            )}
          </For>
        </h1>
        <p class="audience-intro landing-hero-line" style={{ "--landing-hero-line": 1 }}>
          <span>{props.page.intro}</span>
        </p>
        <div id="download" class="audience-hero-actions landing-hero-line" style={{ "--landing-hero-line": 2 }}>
          <div ref={action} class="audience-hero-action audience-for-computer">
            <AudienceDownloadButton last={props.last} onDownload={props.onDownload} />
          </div>
          <div id={AUDIENCE_PHONE_ID} class="audience-hero-action audience-for-phone">
            <AudiencePhoneForm slug={props.page.slug} />
          </div>
          <ButtonLink
            to={OPENBOT_LINKS.contact}
            variant="secondary"
            size="lg"
            icon="contact"
            class="landing-button-glass audience-hero-contact"
          >
            {AUDIENCE_TEXT.contact}
          </ButtonLink>
        </div>
      </div>
      <div class="audience-demo audience-for-computer">
        <a class="audience-skip" href={`#${AUDIENCE_AFTER_DEMO_ID}`}>
          {AUDIENCE_TEXT.demo.skip}
        </a>
        <LandingAppPreview
          ref={(element) => {
            preview = element;
          }}
          onReady={previewReady.open}
          revealAfter={beamImpact.opened}
          scene={props.page.slug}
          title={AUDIENCE_TEXT.demo.title}
          loadingLabel={AUDIENCE_TEXT.demo.loading}
        />
      </div>
    </section>
  );
}

function AudienceTrust() {
  const text = AUDIENCE_TEXT.trust;
  return (
    <p id={AUDIENCE_AFTER_DEMO_ID} class="audience-trust" tabindex="-1">
      {text.people.before}{" "}
      <span class="audience-trust-people" aria-hidden="true">
        <For each={TRUST_PEOPLE}>{(person) => <LandingFace person={person} class="audience-trust-person" />}</For>
      </span>{" "}
      <strong>{text.people.count}</strong>
      {text.people.after} {text.stars.before}{" "}
      <a href={OPENBOT_LINKS.repository} target="_blank" rel={EXTERNAL_LINK_REL}>
        {text.stars.count(GITHUB_STAR_COUNT)}
      </a>
      {text.stars.after} {text.models.before}{" "}
      <For each={AUDIENCE_PROVIDERS}>
        {(model, index) => (
          <>
            <strong class="audience-trust-model">
              <ProviderLogo provider={model.provider} />
              {model.name}
            </strong>
            {index() < AUDIENCE_PROVIDERS.length - 1 ? ", " : " "}
          </>
        )}
      </For>
      {text.models.after}
    </p>
  );
}

function AudienceExamples(props: { page: AudiencePageContent }) {
  return (
    <section class="audience-section" aria-labelledby="audience-examples-title">
      <h2 id="audience-examples-title">{AUDIENCE_TEXT.examplesHeading}</h2>
      <ul class="audience-examples">
        <For each={props.page.examples}>{(example) => <AudienceExampleCard example={example} />}</For>
      </ul>
    </section>
  );
}

function AudienceExampleCard(props: { example: AudienceExample }) {
  let stage: HTMLDivElement | undefined;
  const revealed = createLandingReveal(() => stage, { rootMargin: "0px 0px -15% 0px" });
  return (
    <li class="audience-example">
      <p class="audience-example-text">
        <strong>{props.example.title}</strong> {props.example.text}
      </p>
      <div ref={stage} class="audience-example-stage" data-revealed={revealed() ? "true" : "false"}>
        <ExampleVisual visual={props.example.visual} />
      </div>
    </li>
  );
}

function AudienceFaq() {
  return (
    <section class="audience-section" aria-labelledby="audience-faq-title">
      <div class="landing-faq-layout">
        <h2 id="audience-faq-title" class="landing-faq-heading">
          {AUDIENCE_TEXT.faq.heading}
        </h2>
        <div class="landing-faq-body">
          <div class="compare-faq-list">
            <For each={AUDIENCE_TEXT.faq.items}>
              {(entry) => (
                <details class="compare-faq-item">
                  <summary class="compare-faq-question">
                    {entry.question}
                    <LandingIcon name="chevron-down" class="compare-faq-chevron" />
                  </summary>
                  <p class="compare-faq-answer">{entry.answer}</p>
                </details>
              )}
            </For>
          </div>
        </div>
      </div>
    </section>
  );
}
