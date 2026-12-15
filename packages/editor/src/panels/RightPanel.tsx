/** Right side: Design / Prototype / Code for the selection, or the comments list in comment mode. */
import { useEditor, type RightTab } from "../state/store";
import { PanelTabs } from "../ui/Tabs";
import { CodePanel } from "./CodePanel";
import { CommentsPanel } from "./comments/CommentsPanel";
import { DesignTab } from "./properties/PropertiesPanel";
import { PrototypePanel } from "./PrototypePanel";
import { PanelActions, ZoomMenu } from "../app/PanelActions";

const TABS: { id: RightTab; label: string }[] = [
  { id: "design", label: "Design" },
  { id: "prototype", label: "Prototype" },
  { id: "code", label: "Code" },
];

export function RightPanel() {
  const tab = useEditor((s) => s.rightTab);
  const comments = useEditor((s) => s.commentsOpen);
  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden border-l bg-background">
      <PanelActions />
      {comments ? <CommentsPanel /> : <Properties tab={tab} />}
    </div>
  );
}

function Properties({ tab }: { tab: RightTab }) {
  return (
    <aside className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-label="Properties">
      <PanelTabs label="Right panel" tabs={TABS} value={tab} onChange={(t) => useEditor.getState().set({ rightTab: t })} end={<ZoomMenu />}>
        {tab === "design" && <DesignTab />}
        {tab === "prototype" && <PrototypePanel />}
        {tab === "code" && <CodePanel />}
      </PanelTabs>
    </aside>
  );
}
