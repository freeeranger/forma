/** Pages and layers on a phone: to find something, not to rearrange it. Picking a layer shows it on the canvas. */
import { Search, X } from "@/ui/icons";
import { showLayer } from "../../commands/editing";
import { LayersPanel, useLayerView } from "../../panels/Layers";
import { Pages } from "../../panels/LeftPanel";
import { useEditor } from "../../state/store";
import { SheetHeader, SheetIconButton } from "./SheetHeader";

const close = () => useEditor.getState().set({ layersOpen: false });

function pick(id: string) {
  useEditor.getState().select(id);
  close();
  // Once its own sheet is on the way, so it's shown above that.
  setTimeout(() => showLayer(id), 60);
}

export function LayersHeader() {
  const searching = useLayerView((s) => s.searching);
  const toggle = () => {
    useLayerView.setState({ searching: !searching, query: "" });
    if (!searching) requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".layer-search input")?.focus());
  };
  return (
    <SheetHeader title="Layers">
      <SheetIconButton label="Search layers" pressed={searching} onClick={toggle}>
        <Search />
      </SheetIconButton>
      <SheetIconButton label="Close layers" onClick={close}>
        <X />
      </SheetIconButton>
    </SheetHeader>
  );
}

export function LayersBody() {
  const searching = useLayerView((s) => s.searching);
  return (
    <>
      {!searching && <Pages className="max-h-none" onGo={close} />}
      <LayersPanel onPick={pick} />
    </>
  );
}
