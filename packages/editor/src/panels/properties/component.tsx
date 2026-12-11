/** Component section: create a component, or see what an instance is and reset / detach it. */
import { Component, Diamond } from "lucide-react";
import { directInstancesOf, getNode, instanceMain, instanceRootOf, isComponent, isDirectInstance, layerName } from "@design/core";
import { createComponentFromSelection, detachSelection, goToMain, resetSelection } from "../../commands";
import { doc } from "../../doc";
import { insertAsset } from "../assets/drag";
import { useEditor } from "../../state";
import { Button } from "@/ui/button";
import { Note, Section } from "./controls";

const NOTE = "flex items-center gap-1.5 text-foreground";

export function ComponentSection({ id }: { id: string }) {
  if (isComponent(doc, id)) {
    const instances = directInstancesOf(doc, id);
    return (
      <Section title="Main component">
        <Note className={NOTE}><Component className="size-3.5 flex-none text-component" aria-hidden /> Changes here update {instances.length} instance{instances.length === 1 ? "" : "s"}.</Note>
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="outline" onClick={() => insertAsset({ kind: "component", id })}>Insert instance</Button>
          {instances.length > 0 && <Button variant="outline" onClick={() => useEditor.getState().select(instances)}>Select instances</Button>}
        </div>
      </Section>
    );
  }
  const main = instanceMain(doc, id);
  if (main !== undefined) {
    const exists = !!getNode(doc, main) && isComponent(doc, main);
    return (
      <Section title="Instance">
        <Note className={NOTE}>
          <Diamond className="size-3.5 flex-none text-component" aria-hidden />
          {exists ? (
            <span className="min-w-0 truncate">
              Of{" "}
              <Button variant="link" className="h-auto p-0 text-xs" onClick={() => goToMain(main)}>{layerName(doc, main)}</Button>
            </span>
          ) : "Its main component was deleted."}
        </Note>
        <div className="grid grid-cols-2 gap-1.5">
          {/* An instance inside another instance is reset through the outer one. */}
          {exists && isDirectInstance(doc, id) && <Button variant="outline" onClick={resetSelection} title="Drop overrides: match the main again">Reset</Button>}
          <Button variant="outline" onClick={detachSelection} title="Ctrl+Alt+B">Detach</Button>
        </div>
      </Section>
    );
  }
  if (instanceRootOf(doc, id)) return null; // inside an instance: edits are overrides
  return (
    <Section
      title="Component"
      actions={<Button variant="ghost" size="sm" className="text-primary-text" onClick={createComponentFromSelection} title="Ctrl+Alt+K">Create component</Button>}
    />
  );
}
