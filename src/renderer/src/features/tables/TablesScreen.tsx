import { TablesView } from "@openbot/ui/features/tables/TablesView";
import type { TablesCalls } from "@openbot/ui/features/tables/table-records";
import "../crm/crm-page.css";
import "@openbot/ui/features/crm/crm.css";
import "@openbot/ui/features/tables/tables.css";

export function TablesScreen(props: {
  calls: TablesCalls;
  agents: readonly { id: string; name: string }[];
  initialTable?: string | undefined;
  onOpenUrl: (url: string) => void;
}) {
  return (
    <div class="crm-window-page">
      <TablesView
        calls={props.calls}
        agents={props.agents}
        initialTable={props.initialTable}
        onOpenUrl={props.onOpenUrl}
      />
    </div>
  );
}
