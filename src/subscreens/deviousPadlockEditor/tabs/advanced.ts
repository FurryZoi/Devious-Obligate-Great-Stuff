import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";

export class AdvancedDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.advanced");
    }

    public load(): void {
        const state = this.subscreen.state;

        const settingsContainer = this.subscreen.createFlexContainer({
            x: 100,
            y: 200,
            width: 1750,
            height: 625,
            direction: "column",
            gap: 2
        });

        this.subscreen.createCheckbox({
            text: getText("settings.devious_padlock_editor.prevent_cheat_commands"),
            parent: settingsContainer,
            isChecked: !!(state.updatePayload.preventCheatCommands ?? state.padlockSettings.preventCheatCommands),
            isDisabled: () => !this.subscreen.canEdit(),
            onChange: () => {
                state.updatePayload.preventCheatCommands = !(state.updatePayload.preventCheatCommands ?? state.padlockSettings.preventCheatCommands);
            }
        });

        this.subscreen.createCheckbox({
            text: getText("settings.devious_padlock_editor.hide_unlock_timer"),
            parent: settingsContainer,
            isChecked: !!(state.updatePayload.hideUnlockTimer ?? state.padlockSettings.hideUnlockTimer),
            isDisabled: () => !this.subscreen.canEdit(),
            onChange: () => {
                state.updatePayload.hideUnlockTimer = !(state.updatePayload.hideUnlockTimer ?? state.padlockSettings.hideUnlockTimer);
            }
        });
    }

    public run(): void {

    }

    public unload(): void {

    }
}