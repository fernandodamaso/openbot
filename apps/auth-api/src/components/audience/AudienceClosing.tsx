import { For } from "solid-js";
import { AUDIENCE_TEXT, type AudiencePageContent } from "../../lib/audience-pages";
import { createLandingReveal } from "../landing/createLandingReveal";
import { type AudienceDownload, AudienceDownloadButton } from "./AudienceDownload";
import { AudiencePhoneLink } from "./AudiencePhoneLink";
import "./AudienceClosing.css";

export function AudienceClosing(props: {
  page: AudiencePageContent;
  last: AudienceDownload | undefined;
  onDownload: (download: AudienceDownload) => void;
}) {
  let scene: HTMLDivElement | undefined;
  const revealed = createLandingReveal(() => scene, { rootMargin: "0px 0px -18% 0px" });

  return (
    <section class="audience-closing" aria-labelledby="audience-closing-title">
      <h2 id="audience-closing-title" class="audience-closing-title">
        <For each={props.page.closing.split("\n")}>{(line) => <span>{line} </span>}</For>
      </h2>
      <div class="audience-closing-action">
        <div class="audience-for-computer">
          <AudienceDownloadButton
            label={AUDIENCE_TEXT.closing.action}
            last={props.last}
            onDownload={props.onDownload}
          />
        </div>
        <AudiencePhoneLink
          label={AUDIENCE_TEXT.phone.submit}
          class="landing-button landing-button-primary landing-button-lg"
        />
      </div>
      <div ref={scene} class="audience-closing-scene" data-revealed={revealed() ? "true" : "false"}>
        <img
          src={`/audience/${props.page.slug}.webp`}
          alt=""
          width="1600"
          height="600"
          loading="lazy"
          decoding="async"
        />
      </div>
    </section>
  );
}
