import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";

export class AdvancedDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.advanced");
    }

    public load(): void {
        const state = this.subscreen.state;
        this.subscreen.createCheckbox({
            text: getText("settings.devious_padlock_editor.prevent_cheat_commands"),
            x: 100,
            y: 200,
            width: 800,
            isChecked: state.mode === "inspect-padlock" ? !!state.padlockSettings.preventCheatCommands : !!state.profile.preventCheatCommands,
            isDisabled: () => !this.subscreen.canEdit(),
            onChange: () => {
                if (state.mode === "inspect-padlock") {
                    state.padlockSettings.preventCheatCommands = !state.padlockSettings.preventCheatCommands;
                } else {
                    state.profile.preventCheatCommands = !state.profile.preventCheatCommands;
                }
            }
        });
    }

    public run(): void {

    }

    public unload(): void {

    }
}