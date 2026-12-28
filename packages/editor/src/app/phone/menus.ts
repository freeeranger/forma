/** The phone's main menu, behind the design's name: what the bars and sheets don't have a place for. */
import { ImageUp, Share2 } from "@/ui/icons";
import { item } from "../../commands/actions";
import { frameInView } from "../../commands/editing";
import { renameEntry } from "../../commands/renameDesign";
import { shareImage } from "../../commands/shareImage";
import { fileId } from "../../lib/api";
import { useEditor } from "../../state/store";
import { tidy, type MenuEntry } from "../../ui/Menu";

export function phoneMenu(): MenuEntry[] {
  const { hosted, followAI, set, features } = useEditor.getState();
  const frame = frameInView();
  return tidy([
    item("view.fit"),
    features.chat && item("view.followAI", { checked: followAI }),
    "separator",
    renameEntry(),
    item("file.brief"),
    item("file.versions"),
    item("file.import"),
    "separator",
    frame !== undefined && { label: "Share as image…", icon: ImageUp, run: () => void shareImage([frame]) },
    hosted?.user && fileId !== null && { label: "Share…", icon: Share2, run: () => set({ dialog: "share" }) },
    "separator",
    item("file.settings"),
  ]);
}
