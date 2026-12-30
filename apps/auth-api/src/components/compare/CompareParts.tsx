import { AppLogo, ProviderLogo } from "@openbot/brand";
import type { JSX } from "@solidjs/web";
import { Link } from "@tanstack/solid-router";
import { For, Show } from "solid-js";
import type { ComparePage, ComparisonRow, OpenBotPlan, RoundupApp } from "../../content/compare/comparison";
import { type CollectionArticle, type ContentCollection, formatArticleDate } from "../../lib/content-collection";
import { EXTERNAL_LINK_REL } from "../../lib/landing-links";
import { ArticleGradient } from "../content/ArticleGradient";
import { createLandingReveal } from "../landing/createLandingReveal";
import { LandingIcon } from "../landing/LandingIcon";
import { RivalMark } from "./RivalMark";
import type { RivalMarkName } from "./rival-mark-shapes";
import "./Compare.css";
import "../content/Article.css";

export function appMark(app: Pick<RoundupApp, "mark">) {
  return app.mark === "openbot" ? undefined : app.mark;
}

export function CompareHero(props: {
  collection: ContentCollection;
  article: CollectionArticle;
  eyebrow: string;
  title: JSX.Element;
  standfirst: string;
  checkedAt: string;
  children: JSX.Element;
}) {
  return (
    <header class="compare-hero">
      <div class="compare-hero-copy" data-enter="post-copy">
        <Link class="post-article-back" to={props.collection.indexRoute}>
          {props.collection.backLabel}
        </Link>
        <p class="compare-eyebrow">{props.eyebrow}</p>
        <h1 class="compare-title">{props.title}</h1>
        <p class="compare-standfirst">{props.standfirst}</p>
        <CheckedMeta checkedAt={props.checkedAt} />
      </div>

      <div class="compare-stage" aria-hidden="true">
        <ArticleGradient
          title={props.article.title}
          art={{ collection: props.collection, slug: props.article.slug, shape: "featured" }}
          mode="live"
          class="compare-stage-art"
        />
        {props.children}
      </div>
    </header>
  );
}

export function RevealSection(props: {
  class: string;
  titleId: string;
  title: string;
  id?: string;
  children: JSX.Element;
}) {
  let section: HTMLElement | undefined;
  const revealed = createLandingReveal(() => section, { rootMargin: "0px 0px -15% 0px" });

  return (
    <section
      ref={section}
      id={props.id}
      class={`compare-section ${props.class}`}
      aria-labelledby={props.titleId}
      data-revealed={revealed() ? "true" : "false"}
    >
      <h2 class="compare-heading" id={props.titleId}>
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

export interface SideProps<Side extends string = string> {
  side: Side;
  name: string;
  mark?: RivalMarkName | undefined;
}

function SideMark(props: { mark?: RivalMarkName | undefined; class: string; blink?: boolean }) {
  return (
    <Show
      when={props.mark}
      fallback={<AppLogo variant="production" animation={props.blink ? "blink" : "none"} class={props.class} />}
    >
      {(mark) => <RivalMark name={mark()} class={`${props.class} compare-mark-rival`} />}
    </Show>
  );
}

export function CompareMarks(props: { sides: readonly [SideProps, SideProps]; small?: boolean }) {
  return (
    <span class={props.small ? "compare-marks compare-marks-small" : "compare-marks"}>
      <CompareMarkSide {...props.sides[0]} small={props.small} />
      <span class="compare-vs">vs</span>
      <CompareMarkSide {...props.sides[1]} small={props.small} />
    </span>
  );
}

export function CompareMarkRow(props: { apps: readonly Pick<RoundupApp, "mark">[]; small?: boolean }) {
  return (
    <span class={props.small ? "compare-marks compare-marks-small compare-mark-row" : "compare-marks compare-mark-row"}>
      <For each={props.apps}>
        {(app) => (
          <span class="compare-mark">
            <SideMark mark={appMark(app)} class="compare-mark-logo" />
          </span>
        )}
      </For>
    </span>
  );
}

function CompareMarkSide(props: SideProps & { small?: boolean | undefined }) {
  return (
    <span class="compare-mark" data-side={props.side}>
      <SideMark mark={props.mark} class="compare-mark-logo" blink={!props.small} />
      <Show when={!props.small}>
        <span class="compare-mark-name">{props.name}</span>
      </Show>
    </span>
  );
}

export function PlanCard(props: { plan: OpenBotPlan; index: number; highlighted?: boolean }) {
  return (
    <li
      class="compare-plan"
      data-highlighted={props.highlighted ? "true" : undefined}
      style={{ "--compare-index": props.index }}
    >
      <span class="compare-plan-logo-frame" aria-hidden="true">
        {props.plan.provider === "custom" ? (
          <LandingIcon name="cpu" class="compare-plan-logo compare-plan-logo-custom" />
        ) : (
          <ProviderLogo provider={props.plan.provider} class="compare-plan-logo" />
        )}
      </span>
      <span class="compare-plan-name">{props.plan.name}</span>
      <span class="compare-plan-text">{props.plan.plan}</span>
    </li>
  );
}

function ValueCell(props: { side: string; better: string | undefined; text: string }) {
  const isBetter = () => props.better === props.side;
  return (
    <td data-side={props.side} data-better={isBetter() ? "true" : undefined}>
      <Show when={isBetter()}>
        <span class="compare-better-mark">
          <LandingIcon name="check" class="compare-better-icon" />
          <span class="sr-only">Better: </span>
        </span>
      </Show>
      {props.text}
    </td>
  );
}

export function GlanceTable<Side extends string>(props: {
  sides: readonly [SideProps<Side>, SideProps<Side>];
  rows: readonly ComparisonRow<Side>[];
  checkedAt: string;
}) {
  return (
    <div class="compare-table-frame">
      <table class="compare-table">
        <caption class="sr-only">
          {props.sides[0].name} and {props.sides[1].name} compared, as checked on {formatArticleDate(props.checkedAt)}
        </caption>
        <thead>
          <tr>
            <th scope="col">
              <span class="sr-only">Topic</span>
            </th>
            <For each={props.sides}>
              {(side) => (
                <th scope="col" data-side={side.side}>
                  <span class="compare-table-brand">
                    <SideMark mark={side.mark} class="compare-table-logo" />
                    {side.name}
                  </span>
                </th>
              )}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={props.rows}>
            {(row, index) => (
              <tr style={{ "--compare-index": index() }}>
                <th scope="row">
                  <span class="compare-topic">
                    <LandingIcon name={row.icon} class="compare-topic-icon" />
                    {row.topic}
                  </span>
                </th>
                <For each={props.sides}>
                  {(side) => <ValueCell side={side.side} better={row.better} text={row[side.side]} />}
                </For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

function BetterBadge(props: { label: string }) {
  return (
    <span class="compare-better-badge">
      <LandingIcon name="check" class="compare-better-badge-icon" />
      {props.label}
    </span>
  );
}

export function SideLabel(props: Omit<SideProps, "side"> & { class?: string }) {
  return (
    <span class="compare-side-label">
      <SideMark mark={props.mark} class={props.class ?? "compare-side-logo"} />
      {props.name}
    </span>
  );
}

export function ChoiceCard(props: SideProps & { points: readonly string[]; recommended?: boolean }) {
  return (
    <div
      class="compare-card compare-choice"
      data-side={props.side}
      data-better={props.recommended ? "true" : undefined}
    >
      <div class="compare-card-head">
        <h3 class="compare-card-title">
          Choose <SideLabel {...props} /> if
        </h3>
        <Show when={props.recommended}>
          <BetterBadge label="Recommended" />
        </Show>
      </div>
      <ul class="compare-choice-list">
        <For each={props.points}>
          {(point) => (
            <li>
              <Show when={props.recommended} fallback={<span class="compare-choice-dot" aria-hidden="true" />}>
                <LandingIcon name="check" class="compare-choice-check" />
              </Show>
              {point}
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

export function SideCard(props: SideProps & { text: string; better: string | undefined }) {
  const isBetter = () => props.better === props.side;
  return (
    <div class="compare-card" data-side={props.side} data-better={isBetter() ? "true" : undefined}>
      <div class="compare-card-head">
        <h3 class="compare-card-title">
          <SideLabel {...props} />
        </h3>
        <Show when={isBetter()}>
          <BetterBadge label="Better" />
        </Show>
      </div>
      <p class="compare-card-text">{props.text}</p>
    </div>
  );
}

export function UnbrokenName(props: { text: string; names: readonly string[] }) {
  const parts = () => {
    const pattern = props.names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
    return props.text.split(new RegExp(`(${pattern})`, "u"));
  };
  return (
    <For each={parts()}>{(part, index) => (index() % 2 === 1 ? <span class="compare-nowrap">{part}</span> : part)}</For>
  );
}

function CheckedMeta(props: { checkedAt: string }) {
  return (
    <p class="post-meta compare-meta">
      <span>
        Checked <time datetime={props.checkedAt}>{formatArticleDate(props.checkedAt)}</time>
      </span>
      <span aria-hidden="true">·</span>
      <a href="#compare-sources">Sources</a>
    </p>
  );
}

export function CompareFaq(props: { faq: ComparePage["faq"] }) {
  return (
    <RevealSection class="compare-faq" titleId="compare-faq-title" title="Questions">
      <div class="compare-faq-list">
        <For each={props.faq}>
          {(entry, index) => (
            <details class="compare-faq-item" style={{ "--compare-index": index() }}>
              <summary class="compare-faq-question">
                {entry.question}
                <LandingIcon name="chevron-down" class="compare-faq-chevron" />
              </summary>
              <p class="compare-faq-answer">{entry.answer}</p>
            </details>
          )}
        </For>
      </div>
    </RevealSection>
  );
}

export function CompareSources(props: { subject: string; page: Pick<ComparePage, "sources" | "checkedAt"> }) {
  return (
    <RevealSection class="compare-sources" titleId="compare-sources-title" title="Sources" id="compare-sources">
      <p class="compare-sources-note">
        Every statement about {props.subject} comes from the pages below, checked on{" "}
        <time datetime={props.page.checkedAt}>{formatArticleDate(props.page.checkedAt)}</time>. They can change after
        that date.
      </p>
      <ul class="compare-sources-list">
        <For each={props.page.sources}>
          {(source) => (
            <li>
              <a href={source.url} target="_blank" rel={EXTERNAL_LINK_REL}>
                {source.label}
                <LandingIcon name="arrow-up-right" class="compare-sources-icon" />
              </a>
            </li>
          )}
        </For>
      </ul>
    </RevealSection>
  );
}
