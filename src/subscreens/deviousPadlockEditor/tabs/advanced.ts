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
            isChecked: !!(state.updatePayload.preventCheatCommands ?? state.padlockSettings.preventCheatCommands),
            isDisabled: () => !this.subscreen.canEdit(),
            onChange: () => {
                state.updatePayload.preventCheatCommands = !(state.updatePayload.preventCheatCommands ?? state.padlockSettings.preventCheatCommands);
            }
        });
    }

    public run(): void {

    }

    public unload(): void {

    }
}