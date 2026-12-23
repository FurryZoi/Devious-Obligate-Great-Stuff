import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";
import { KeyHolderMinimumRole, deviousPadlockModule, BasePadlock } from "modules/deviousPadlock";

const minimumRolesNames = {
    [KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER]: () => getText("common.minimum_roles.public"),
    [KeyHolderMinimumRole.FRIEND]: () => getText("common.minimum_roles.friend"),
    [KeyHolderMinimumRole.WHITELIST]: () => getText("common.minimum_roles.whitelist"),
    [KeyHolderMinimumRole.FAMILY]: () => getText("common.minimum_roles.family"),
    [KeyHolderMinimumRole.LOVER]: () => getText("common.minimum_roles.lover"),
    [KeyHolderMinimumRole.OWNER]: () => getText("common.minimum_roles.owner")
}

export class KeyHoldersDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.key_holders");
    }

    public load(): void {
        const state = this.subscreen.state;
        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.minimum_role"),
            x: 100,
            y: 155,
            width: 800,
            padding: 1,
            withBackground: true,
        });

        this.subscreen.createBackNextButton({
            x: 100,
            y: 240,
            width: 800,
            height: 80,
            currentIndex: Object.values(KeyHolderMinimumRole)
                .slice(Object.values(KeyHolderMinimumRole).length / 2)
                .indexOf((state.updatePayload.minimumRole ?? state.padlockSettings.minimumRole) ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER),
            items: Object.values(KeyHolderMinimumRole)
                .slice(Object.values(KeyHolderMinimumRole).length / 2)
                .map((r) => [minimumRolesNames[r as KeyHolderMinimumRole](), r]),
            onChange: (value) => {
                state.updatePayload.minimumRole = value;
            },
            isDisabled: (value) => {
                return (
                    !this.subscreen.canEdit()
                    || !deviousPadlockModule.canSetKeyHolderMinimumRole(Player, state.targetCharacter, value)
                    || !!(state.updatePayload.baseLock ?? state.padlockSettings.baseLock) && deviousPadlockModule.getBasePadlockMinimumRole(state.updatePayload.baseLock ?? state.padlockSettings.baseLock!, value) !== value
                );
            }
        });

        this.subscreen.createInputList({
            title: getText("settings.devious_padlock_editor.member_numbers"),
            x: 100,
            y: 425,
            width: 800,
            height: 500,
            value: [...(state.updatePayload.memberNumbers ?? state.padlockSettings.memberNumbers ?? [])],
            numbersOnly: true,
            playerPicker: true,
            isDisabled: () => !this.subscreen.canEdit() || (state.updatePayload.baseLock ?? state.padlockSettings.baseLock ?? BasePadlock.EXCLUSIVE) !== BasePadlock.EXCLUSIVE,
            onChange: (value) => {
                state.updatePayload.memberNumbers = value.map((v) => typeof v === "string" ? CommonParseInt(v) : v).filter(v => v !== null);
            }
        });

        this.subscreen.createText({
            x: 1200,
            y: 210,
            width: 700,
            height: 200,
            text: getText("settings.devious_padlock_editor.minimum_role_description"),
            withBackground: true,
            padding: 2
        });

        this.subscreen.createText({
            x: 1000,
            y: 450,
            width: 900,
            height: 175,
            text: getText("settings.devious_padlock_editor.member_numbers_description"),
            withBackground: true,
            padding: 2
        });
    }

    public run(): void {
        this.subscreen.drawPolylineArrow({
            points: [
                {
                    x: 1180,
                    y: 350
                },
                {
                    x: 1100,
                    y: 350
                },
                {
                    x: 1100,
                    y: 280
                },
                {
                    x: 925,
                    y: 280
                }
            ]
        });

        this.subscreen.drawPolylineArrow({
            points: [
                {
                    x: 1450,
                    y: 650
                },
                {
                    x: 1450,
                    y: 800
                },
                {
                    x: 925,
                    y: 800
                }
            ]
        });
    }

    public unload(): void {

    }
}