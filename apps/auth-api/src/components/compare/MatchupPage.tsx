import { Link } from "@tanstack/solid-router";
import { For, Show } from "solid-js";
import {
  comparisonScore,
  type MatchupComparison,
  OPENBOT_PLANS,
  type OpenBotPlan,
} from "../../content/compare/comparison";
import { PROVIDER_PAGES, providerPageSlug } from "../../content/providers";
import type { CollectionArticle, ContentCollection } from "../../lib/content-collection";
import { DataArticleFrame } from "../content/DataArticleFrame";
import { LandingIcon } from "../landing/LandingIcon";
import { CompareBenchmark } from "./CompareBenchmark";
import {
  ChoiceCard,
  CompareFaq,
  CompareHero,
  CompareMarks,
  CompareSources,
  GlanceTable,
  PlanCard,
  RevealSection,
  SideCard,
  type SideProps,
  UnbrokenName,
} from "./CompareParts";
import "./Compare.css";
import "../providers/Provider.css";

export interface MatchupPageProps {
  collection: ContentCollection<"compare">;
  article: CollectionArticle;
  matchup: MatchupComparison;
}

export function MatchupPage(props: MatchupPageProps) {
  const sideA = (): SideProps<"a"> => ({ side: "a", ...props.matchup.products[0] });
  const sideB = (): SideProps<"b"> => ({ side: "b", ...props.matchup.products[1] });
  const names = () => props.matchup.products.map((product) => product.name);
  const score = () => comparisonScore(props.matchup.rows, ["a", "b"]);
  const topics = () => props.matchup.rows.length;
  const isCompared = (plan: OpenBotPlan) =>
    props.matchup.products.some((product) => product.provider === plan.provider);
  const plans = () => [...OPENBOT_PLANS.filter(isCompared), ...OPENBOT_PLANS.filter((plan) => !isCompared(plan))];
  const setups = () =>
    props.matchup.products.flatMap((product) => {
      const slug = providerPageSlug(product.provider);
      const page = slug ? PROVIDER_PAGES[slug] : undefined;
      return slug && page ? [{ name: page.name, slug }] : [];
    });

  return (
    <DataArticleFrame collection={props.collection} article={props.article}>
      <CompareHero
        collection={props.collection}
        article={props.article}
        eyebrow="Comparison"
        title={<UnbrokenName text={props.article.title} names={names()} />}
        standfirst={props.article.description}
        checkedAt={props.matchup.checkedAt}
      >
        <CompareMarks sides={[sideA(), sideB()]} />
      </CompareHero>

      <RevealSection class="compare-answer" titleId="compare-answer-title" title="The short answer">
        <p class="compare-answer-text">{props.matchup.answer}</p>
        <div class="compare-pair">
          <ChoiceCard {...sideA()} points={props.matchup.chooseA} />
          <ChoiceCard {...sideB()} points={props.matchup.chooseB} />
        </div>
      </RevealSection>

      <RevealSection class="compare-glance" titleId="compare-glance-title" title="At a glance">
        <p class="compare-glance-summary">
          {sideA().name} wins {score()[0]} of {topics()} topics, and {sideB().name} wins {score()[1]}.
          <Show when={score()[0] + score()[1] < topics()}> The rest are a draw.</Show>
        </p>
        <GlanceTable sides={[sideA(), sideB()]} rows={props.matchup.rows} checkedAt={props.matchup.checkedAt} />
      </RevealSection>

      <Show when={props.matchup.benchmark}>{(benchmark) => <CompareBenchmark benchmark={benchmark()} />}</Show>

      <RevealSection class="compare-plans" titleId="compare-plans-title" title="You don't have to pick one">
        <p class="compare-plans-lead">{props.matchup.bothInOpenBot}</p>
        <ul class="compare-plans-grid">
          <For each={plans()}>
            {(plan, index) => <PlanCard plan={plan} index={index()} highlighted={isCompared(plan)} />}
          </For>
        </ul>
        <Show when={setups().length > 0}>
          <ul class="provider-related-list">
            <For each={setups()}>
              {(setup) => (
                <li>
                  <Link to="/providers/$slug" params={{ slug: setup.slug }}>
                    Set up {setup.name} in OpenBot
                    <LandingIcon name="arrow-right" class="provider-step-arrow provider-related-arrow" />
                  </Link>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </RevealSection>

      <p class="compare-intro">{props.matchup.intro}</p>

      <For each={props.matchup.sections}>
        {(section, index) => (
          <RevealSection class="compare-depth" titleId={`compare-depth-${index()}`} title={section.title}>
            <div class="compare-pair">
              <SideCard {...sideA()} text={section.a} better={section.better} />
              <SideCard {...sideB()} text={section.b} better={section.better} />
            </div>
          </RevealSection>
        )}
      </For>

      <CompareFaq faq={props.matchup.faq} />

      <CompareSources subject={`${sideA().name} and ${sideB().name}`} page={props.matchup} />
    </DataArticleFrame>
  );
}
