/** Right side: Design / Prototype / Code for the selection, or the comments list in comment mode. */
import { PanelRightClose } from "lucide-react";
import { withKeys } from "../keys";
import { setPanels, useEditor, type RightTab } from "../state";
import { TabPanel, Tabs } from "../ui/Tabs";
import { CodePanel } from "./CodePanel";
import { CommentsPanel } from "./comments/CommentsPanel";
import { DesignTab } from "./properties/PropertiesPanel";
import { PrototypePanel } from "./PrototypePanel";

const TABS: { id: RightTab; label: string }[] = [
  { id: "design", label: "Design" },
  { id: "prototype", label: "Prototype" },
  { id: "code", label: "Code" },
];

export function RightPanel() {
  const tab = useEditor((s) => s.rightTab);
  const comments = useEditor((s) => s.commentsOpen);
  if (comments) return <CommentsPanel />;
  return (
    <aside className="panel panel-right" aria-label="Properties">
      <Tabs
        id="right"
        label="Right panel"
        tabs={TABS}
        value={tab}
        onChange={(t) => useEditor.getState().set({ rightTab: t })}
        end={
          <button className="icon-btn" aria-label="Hide right panel" title={withKeys("Hide right panel", "Mod+\\")} onClick={() => setPanels({ right: false })}>
            <PanelRightClose size={14} />
          </button>
        }
      />
      <TabPanel id="right" value={tab} title={TABS.find((t) => t.id === tab)!.label}>
        {tab === "design" && <DesignTab />}
        {tab === "prototype" && <PrototypePanel />}
        {tab === "code" && <CodePanel />}
      </TabPanel>
    </aside>
  );
}
