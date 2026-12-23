import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";

export class NoteDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.note");
    }

    public load(): void {
        const state = this.subscreen.state;
        const note = this.subscreen.createInput({
            x: 200,
            y: 200,
            width: 1600,
            height: 600,
            textArea: true,
            value: state.updatePayload.note ?? state.padlockSettings.note ?? "",
            placeholder: getText("settings.devious_padlock_editor.note_placeholder"),
            isDisabled: () => !this.subscreen.canEdit(),
            onChange: () => {
                state.updatePayload.note = note.value;
            }
        });
    }

    public run(): void {

    }

    public unload(): void {

    }
}