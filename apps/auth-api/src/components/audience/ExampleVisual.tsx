import "./ExampleVisual.css";
import type { AudienceVisual } from "../../lib/audience-pages";
import { ChangelogVisual } from "./visuals/ChangelogVisual";
import { ConnectVisual } from "./visuals/ConnectVisual";
import { DraftsVisual } from "./visuals/DraftsVisual";
import { HandoffVisual } from "./visuals/HandoffVisual";
import { ImportVisual } from "./visuals/ImportVisual";
import { ModelVisual } from "./visuals/ModelVisual";
import { QuoteVisual } from "./visuals/QuoteVisual";
import { RelayVisual } from "./visuals/RelayVisual";
import { ReportVisual } from "./visuals/ReportVisual";
import { RoutineVisual } from "./visuals/RoutineVisual";
import { ThreadVisual } from "./visuals/ThreadVisual";
import { TriageVisual } from "./visuals/TriageVisual";

function picture(visual: AudienceVisual) {
  switch (visual.kind) {
    case "report":
      return <ReportVisual visual={visual} />;
    case "relay":
      return <RelayVisual visual={visual} />;
    case "drafts":
      return <DraftsVisual visual={visual} />;
    case "quote":
      return <QuoteVisual visual={visual} />;
    case "triage":
      return <TriageVisual visual={visual} />;
    case "changelog":
      return <ChangelogVisual visual={visual} />;
    case "handoff":
      return <HandoffVisual visual={visual} />;
    case "connect":
      return <ConnectVisual visual={visual} />;
    case "routine":
      return <RoutineVisual visual={visual} />;
    case "model":
      return <ModelVisual visual={visual} />;
    case "thread":
      return <ThreadVisual visual={visual} />;
    case "import":
      return <ImportVisual visual={visual} />;
  }
}

export function ExampleVisual(props: { visual: AudienceVisual }) {
  return (
    <div class="audience-visual" aria-hidden="true">
      {picture(props.visual)}
    </div>
  );
}
