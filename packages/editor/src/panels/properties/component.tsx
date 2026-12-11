/** Component section: create a component, or see what an instance is and reset / detach it. */
import { Component, Diamond } from "lucide-react";
import { directInstancesOf, getNode, instanceMain, instanceRootOf, isComponent, isDirectInstance, layerName } from "@design/core";
import { createComponentFromSelection, detachSelection, goToMain, resetSelection } from "../../commands";
import { doc } from "../../doc";
import { insertAsset } from "../assets/drag";
import { useEditor } from "../../state";
import { Section } from "./controls";

export function ComponentSection({ id }: { id: string }) {
  if (isComponent(doc, id)) {
    const instances = directInstancesOf(doc, id);
    return (
      <Section title="Main component">
        <p className="prop-note component-note"><Component size={12} aria-hidden /> Changes here update {instances.length} instance{instances.length === 1 ? "" : "s"}.</p>
        <div className="button-row">
          <button className="btn" onClick={() => insertAsset({ kind: "component", id })}>Insert instance</button>
          {instances.length > 0 && <button className="btn" onClick={() => useEditor.getState().select(instances)}>Select instances</button>}
        </div>
      </Section>
    );
  }
  const main = instanceMain(doc, id);
  if (main !== undefined) {
    const exists = !!getNode(doc, main) && isComponent(doc, main);
    return (
      <Section title="Instance">
        <p className="prop-note component-note">
          <Diamond size={12} aria-hidden />
          {exists ? <>Of <button className="link-btn" onClick={() => goToMain(main)}>{layerName(doc, main)}</button></> : "Its main component was deleted."}
        </p>
        <div className="button-row">
          {/* An instance inside another instance is reset through the outer one. */}
          {exists && isDirectInstance(doc, id) && <button className="btn" onClick={resetSelection} title="Drop overrides: match the main again">Reset</button>}
          <button className="btn" onClick={detachSelection} title="Ctrl+Alt+B">Detach</button>
        </div>
      </Section>
    );
  }
  if (instanceRootOf(doc, id)) return null; // inside an instance: edits are overrides
  return (
    <Section
      title="Component"
      actions={<button className="btn btn-small" onClick={createComponentFromSelection} title="Ctrl+Alt+K">Create component</button>}
    />
  );
}
