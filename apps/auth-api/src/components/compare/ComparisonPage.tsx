import { For } from "solid-js";
import { type Comparison, comparisonScore, OPENBOT_PLANS } from "../../content/compare/comparison";
import type { CollectionArticle, ContentCollection } from "../../lib/content-collection";
import { DataArticleFrame } from "../content/DataArticleFrame";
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
import { RivalMark } from "./RivalMark";
import "./Compare.css";

export interface ComparisonPageProps {
  collection: ContentCollection<"compare">;
  article: CollectionArticle;
  comparison: Comparison;
}

export function ComparisonPage(props: ComparisonPageProps) {
  const rival = () => props.comparison.rival;
  const openbot: SideProps<"openbot"> = { side: "openbot", name: "OpenBot" };
  const rivalSide = (): SideProps<"rival"> => ({ side: "rival", name: rival().name, mark: rival().mark });
  const score = () => comparisonScore(props.comparison.rows, ["openbot", "rival"]);
  const topics = () => props.comparison.rows.length;

  return (
    <DataArticleFrame collection={props.collection} article={props.article}>
      <CompareHero
        collection={props.collection}
        article={props.article}
        eyebrow="Comparison"
        title={<UnbrokenName text={props.article.title} names={[rival().name]} />}
        standfirst={props.article.description}
        checkedAt={props.comparison.checkedAt}
      >
        <CompareMarks sides={[openbot, rivalSide()]} />
      </CompareHero>

      <RevealSection class="compare-answer" titleId="compare-answer-title" title="The short answer">
        <p class="compare-answer-text">{props.comparison.answer}</p>
        <div class="compare-pair">
          <ChoiceCard {...openbot} points={props.comparison.chooseOpenBot} recommended />
          <ChoiceCard {...rivalSide()} points={props.comparison.chooseRival} />
        </div>
      </RevealSection>

      <RevealSection class="compare-plans" titleId="compare-plans-title" title="Use the plans you already pay for">
        <p class="compare-plans-lead">
          OpenBot sells you no model. Sign in to the AI plans you already have, or connect your own model, and give each
          agent the one that fits its job.
        </p>
        <ul class="compare-plans-grid">
          <For each={OPENBOT_PLANS}>{(plan, index) => <PlanCard plan={plan} index={index()} />}</For>
        </ul>
        <p class="compare-plans-rival">
          <RivalMark name={rival().mark} class="compare-plans-rival-logo compare-mark-rival" />
          <span>
            <strong>{rival().name}:</strong> {props.comparison.rivalPlans}
          </span>
        </p>
      </RevealSection>

      <RevealSection class="compare-glance" titleId="compare-glance-title" title="At a glance">
        <p class="compare-glance-summary">
          OpenBot is better on {score()[0]} of {topics()} topics, and {rival().name} on {score()[1]}.
        </p>
        <GlanceTable
          sides={[openbot, rivalSide()]}
          rows={props.comparison.rows}
          checkedAt={props.comparison.checkedAt}
        />
      </RevealSection>

      <p class="compare-intro">{props.comparison.intro}</p>

      <For each={props.comparison.sections}>
        {(section, index) => (
          <RevealSection class="compare-depth" titleId={`compare-depth-${index()}`} title={section.title}>
            <div class="compare-pair">
              <SideCard {...openbot} text={section.openbot} better={section.better} />
              <SideCard {...rivalSide()} text={section.rival} better={section.better} />
            </div>
          </RevealSection>
        )}
      </For>

      <CompareFaq faq={props.comparison.faq} />

      <CompareSources subject={rival().name} page={props.comparison} />
    </DataArticleFrame>
  );
}
