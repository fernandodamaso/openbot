import { For } from "solid-js";
import { AUDIENCE_TEXT, type AudienceApproval } from "../../lib/audience-pages";
import { createLandingReveal } from "../landing/createLandingReveal";
import { LandingIcon } from "../landing/LandingIcon";
import { AudienceAvatar } from "./AudienceAvatar";
import "./AudienceControl.css";

const text = AUDIENCE_TEXT.control;

export function AudienceControl(props: { approval: AudienceApproval }) {
  let picture: HTMLDivElement | undefined;
  const revealed = createLandingReveal(() => picture, { rootMargin: "0px 0px -20% 0px" });
  return (
    <section class="audience-section" aria-labelledby="audience-control-title">
      <div class="audience-control">
        <header class="audience-control-copy">
          <h2 id="audience-control-title">{text.heading}</h2>
          <p>{text.text}</p>
        </header>
        <div
          ref={picture}
          class="audience-control-picture"
          aria-hidden="true"
          data-revealed={revealed() ? "true" : "false"}
        >
          <div class="audience-control-computer">
            <div class="audience-control-bar">
              <span class="audience-control-lights">
                <i />
                <i />
                <i />
              </span>
              <span>{props.approval.workflow}</span>
            </div>
            <div class="audience-control-flow">
              <For each={props.approval.steps}>
                {(step) => (
                  <div class="audience-control-step">
                    <span class="audience-control-node">
                      <LandingIcon name="check" />
                    </span>
                    <span>{step}</span>
                    <small>{text.done}</small>
                  </div>
                )}
              </For>
              <div class="audience-control-step" data-state="waiting">
                <span class="audience-control-node" />
                <span>{props.approval.ask}</span>
                <small class="audience-control-waiting">{text.waiting}</small>
              </div>
              <ApprovalCard approval={props.approval} />
            </div>
          </div>
          <div class="audience-control-phone">
            <span class="audience-control-island" />
            <div class="audience-control-contact">
              <AudienceAvatar agent={props.approval.agent} />
              <strong>{props.approval.agent.name}</strong>
              <small class="audience-control-waiting">{text.waiting}</small>
            </div>
            <ApprovalCard approval={props.approval} />
          </div>
        </div>
      </div>
    </section>
  );
}

function ApprovalCard(props: { approval: AudienceApproval }) {
  return (
    <div class="audience-control-ask">
      <strong>{props.approval.subject}</strong>
      <p>{props.approval.draft}</p>
      <div class="audience-control-choice">
        <span data-choice="approve">{text.approve}</span>
        <span>{text.reject}</span>
      </div>
    </div>
  );
}
