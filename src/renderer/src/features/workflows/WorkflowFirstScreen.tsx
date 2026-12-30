import type { WorkflowCatalogs, WorkflowFeatures } from "@openbot/ui/features/workflows/workflow-model";
import {
  startTemplates,
  templateGraph,
  templateStartsByItself,
  WorkflowStart,
  type WorkflowTemplate,
} from "@openbot/ui/features/workflows/workflow-start";
import { useText } from "@openbot/ui/text";
import { createMemo } from "solid-js";
import type { createWorkflowsController } from "./workflows-controller";

type Workflows = ReturnType<typeof createWorkflowsController>;
type NewWorkflow = Parameters<Workflows["props"]["onCreate"]>[0];

export function WorkflowFirstScreen(props: {
  workflows: Workflows;
  features: WorkflowFeatures;
  catalogs: WorkflowCatalogs;
  onBlankCreated: (workflowId: string) => void;
}) {
  const { t } = useText();
  const host = () => ({ t, features: props.features, catalogs: props.catalogs });
  const templates = createMemo(() => startTemplates(host(), props.workflows.props.onSetPaused !== undefined));
  let creating = false;
  const create = async (workflow: NewWorkflow) => {
    if (creating) return undefined;
    creating = true;
    return props.workflows.props.onCreate(workflow).finally(() => {
      creating = false;
    });
  };
  const createFromTemplate = (template: WorkflowTemplate) =>
    create({
      title: t(template.title),
      graph: templateGraph(template, host()),
      ...(templateStartsByItself(template) ? { paused: true } : {}),
    });
  const createBlank = async () => {
    const { onBlankCreated } = props;
    const workflowId = await create({ title: t("workflow.canvas.untitled") });
    if (workflowId !== undefined) onBlankCreated(workflowId);
  };
  return (
    <main class="window-page workflows-notice wfn-stage wfn-canvas" data-frame="window">
      <WorkflowStart
        templates={templates()}
        onTemplate={(template) => void createFromTemplate(template)}
        onBlank={() => void createBlank()}
      />
    </main>
  );
}
