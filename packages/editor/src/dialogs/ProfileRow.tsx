/**
 * Settings: which profile the settings are of, for someone with separate accounts (packages/core/src/profiles.ts). The
 * one picked is the one that's used: by the design that's open, and by new ones.
 */
import { PROFILE_NAME_CHARS, profileNameProblem } from "@forma/core";
import { tidy } from "@/ui/Menu";
import { Pencil, Plus, Trash2 } from "@/ui/icons";
import { Picker } from "@/ui/picker";
import { useAiSettings, type Settings } from "../panels/chat/settings";
import { useEditor } from "../state/store";
import { confirmDialog, promptDialog } from "./ask";
import { Row } from "./settingsLayout";

/** Ask for a name that isn't another one's. */
const askName = (title: string, confirm: string, others: string[], value?: string) =>
  promptDialog({
    title,
    label: "Name",
    placeholder: "Work",
    value,
    confirm,
    maxLength: PROFILE_NAME_CHARS,
    validate: (name) => profileNameProblem(name, others),
  });

export function ProfileRow({ s, act }: { s: Settings /** Do it, and show what went wrong. */; act: (done: Promise<void>) => void }) {
  const design = !!useEditor((x) => x.server);
  const { switchProfile, addProfile, renameProfile, deleteProfile } = useAiSettings.getState();
  const { profiles } = s;
  const shown = profiles.find((p) => p.id === s.profile) ?? profiles[0];
  const others = profiles.filter((p) => p !== shown);
  const names = others.map((p) => p.name);

  const add = async () => {
    const name = await askName("New profile", "Create", [...names, shown.name]);
    if (name) act(addProfile(name));
  };
  const rename = async () => {
    const name = await askName("Rename profile", "Rename", names, shown.name);
    if (name && name !== shown.name) act(renameProfile(shown.id, name));
  };
  const remove = async () => {
    const ok = await confirmDialog({
      title: `Delete “${shown.name}”?`,
      message: `Its keys, variables and Figma token are deleted. Designs that use it go on with ${names[0]}.`,
      confirm: "Delete",
      danger: true,
    });
    if (ok) act(deleteProfile(shown.id));
  };

  return (
    <Row
      title="Profile"
      htmlFor="settings-profile"
      pick
      description={
        !others.length
          ? "Add one for another account, such as work."
          : design
            ? "Each design remembers its own."
            : "New designs start with it."
      }
    >
      <Picker
        id="settings-profile"
        label="Profile"
        value={shown.name}
        items={() =>
          tidy([
            ...profiles.map((p) => ({ label: p.name, checked: p === shown, run: () => p !== shown && act(switchProfile(p.id)) })),
            "separator",
            { label: "New profile…", icon: Plus, run: () => void add() },
            { label: "Rename…", icon: Pencil, run: () => void rename() },
            others.length > 0 && { label: "Delete…", icon: Trash2, danger: true, run: () => void remove() },
          ])
        }
      />
    </Row>
  );
}
