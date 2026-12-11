import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";
import { BasePadlock, deviousPadlockModule } from "modules/deviousPadlock";
import { toastsManager } from "zois-core/toasts";

const basePadlockNames = {
    [BasePadlock.EXCLUSIVE]: () => getText("settings.devious_padlock_editor.base_padlocks.exclusive_padlock"),
    [BasePadlock.LOVERS]: () => getText("settings.devious_padlock_editor.base_padlocks.lovers_padlock"),
    [BasePadlock.OWNER]: () => getText("settings.devious_padlock_editor.base_padlocks.owner_padlock")
};

export class LockingDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.locking");
    }

    public load(): void {
        const state = this.subscreen.state;
        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.combination"),
            width: 850,
            x: 100,
            y: 220,
            withBackground: true,
            padding: 2
        });

        const combinationTypeBtn = this.subscreen.createButton({
            text: `${getText("settings.devious_padlock_editor.type_label")} ${(state.mode === "inspect-padlock" ? state.combinationToLock : state.profile.combination)?.type === "password" ? getText("settings.devious_padlock_editor.password_placeholder") : getText("settings.devious_padlock_editor.pin_placeholder")}`,
            width: 850,
            x: 100,
            y: 325,
            padding: 2,
            isDisabled: () => !this.subscreen.canEdit(),
            onClick: () => {
                if (state.mode === "inspect-padlock") {
                    state.combinationToLock.type = state.combinationToLock.type === "password" ? "pin-code" : "password";
                    combinationTypeBtn.textContent = `${getText("settings.devious_padlock_editor.type_label")} ${state.combinationToLock.type === "password" ? getText("settings.devious_padlock_editor.password_placeholder") : getText("settings.devious_padlock_editor.pin_placeholder")}`;
                    combination.setAttribute("maxlength", state.combinationToLock.type === "password" ? "25" : "6");
                    combination.setAttribute("minlength", state.combinationToLock.type === "password" ? "1" : "6");
                } else {
                    state.profile.combination ??= {
                        type: "password",
                        value: ""
                    };
                    state.profile.combination.type = state.profile.combination.type === "password" ? "pin-code" : "password";
                    combinationTypeBtn.textContent = `${getText("settings.devious_padlock_editor.type_label")} ${state.profile.combination.type === "password" ? getText("settings.devious_padlock_editor.password_placeholder") : getText("settings.devious_padlock_editor.pin_placeholder")}`;
                    combination.setAttribute("maxlength", state.profile.combination.type === "password" ? "25" : "6");
                    combination.setAttribute("minlength", state.profile.combination.type === "password" ? "1" : "6");
                }
            }
        });

        const combination = this.subscreen.createInput({
            placeholder: getText("settings.devious_padlock_editor.combination_placeholder"),
            x: 100,
            y: 435,
            width: 850,
            padding: 2,
            value: (state.mode === "inspect-padlock" ? state.combinationToLock.value : state.profile.combination?.value) ?? "",
            isDisabled: () => !this.subscreen.canEdit(),
            onInput: () => {
                if (state.mode === "inspect-padlock") {
                    if (
                        state.combinationToLock.type === "pin-code" &&
                        Number.isNaN(parseInt(combination.value.slice(-1)))
                    ) return combination.value = combination.value.slice(0, -1);
                    state.combinationToLock.value = combination.value;
                    state.combinationToLock.wasChanged = true;
                } else {
                    if (
                        state.profile.combination?.type === "pin-code" &&
                        Number.isNaN(parseInt(combination.value.slice(-1)))
                    ) return combination.value = combination.value.slice(0, -1);
                    state.profile.combination ??= {
                        type: "password",
                        value: ""
                    };
                    state.profile.combination.value = combination.value;
                }
            }
        });
        combination.setAttribute("maxlength", (state.mode === "inspect-padlock" ? state.combinationToLock : state.profile.combination)?.type === "password" ? "25" : "6");
        combination.setAttribute("minlength", (state.mode === "inspect-padlock" ? state.combinationToLock : state.profile.combination)?.type === "password" ? "1" : "6");

        this.subscreen.createButton({
            text: getText("common.reset"),
            x: 100,
            y: 540,
            padding: 2,
            isDisabled: () => !this.subscreen.canEdit(),
            onClick: () => {
                toastsManager.success({
                    message: getText("toasts.combination_reset"),
                    duration: 3500
                });
                if (state.mode === "inspect-padlock") {
                    state.combinationToLock.value = "";
                    state.combinationToLock.wasChanged = true;
                } else {
                    delete state.profile.combination;
                }
                combination.value = "";
            }
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.unlock_time"),
            x: 1050,
            y: 220,
            width: 850,
            withBackground: true,
            padding: 2
        });

        let unlockTimeValue = "";
        if ((state.mode === "inspect-padlock" ? state.padlockSettings.unlockTime : state.profile.unlockTime) !== undefined) {
            const utcUnlockTime = new Date((state.mode === "inspect-padlock" ? state.padlockSettings : state.profile).unlockTime!);
            const localUnlockTime = new Date(utcUnlockTime.getTime() - (utcUnlockTime.getTimezoneOffset() * 60000));
            unlockTimeValue = localUnlockTime.toISOString().slice(0, 16);
        }
        const unlockTime = this.subscreen.createInput({
            x: 1050,
            y: 325,
            width: 850,
            padding: 2,
            placeholder: getText("settings.devious_padlock_editor.time_placeholder"),
            value: unlockTimeValue,
            onChange: () => {
                if (state.mode === "inspect-padlock") {
                    state.padlockSettings.unlockTime = new Date(unlockTime.value).toISOString();
                } else {
                    state.profile.unlockTime = new Date(unlockTime.value).toISOString();
                }
            },
            isDisabled: () => !this.subscreen.canEdit()
        });
        unlockTime.setAttribute("type", "datetime-local");

        this.subscreen.createButton({
            text: getText("common.reset"),
            x: 1050,
            y: 430,
            padding: 2,
            isDisabled: () => !this.subscreen.canEdit(),
            onClick: () => {
                toastsManager.success({
                    message: getText("toasts.timer_reset"),
                    duration: 3500
                });
                if (state.mode === "inspect-padlock") {
                    state.padlockSettings.unlockTime = "";
                } else {
                    delete state.profile.unlockTime;
                }
                unlockTime.value = "";
            }
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.base_lock"),
            x: 100,
            y: 660,
            width: 850,
            withBackground: true,
            padding: 2
        });

        this.subscreen.createBackNextButton({
            x: 100,
            y: 780,
            width: 850,
            height: 80,
            currentIndex: Object.values(BasePadlock)
                .indexOf((state.mode === "inspect-padlock" ? state.padlockSettings.baseLock : state.profile.baseLock) ?? BasePadlock.EXCLUSIVE),
            items: Object.values(BasePadlock)
                .map((r) => [basePadlockNames[r](), r]),
            onChange: (value) => {
                if (state.mode === "inspect-padlock") {
                    state.padlockSettings.baseLock = value;
                    state.padlockSettings.minimumRole = deviousPadlockModule.getBasePadlockMinimumRole(value, state.padlockSettings.minimumRole);
                    if (value !== BasePadlock.EXCLUSIVE) state.padlockSettings.memberNumbers = [];
                } else {
                    state.profile.baseLock = value;
                    state.profile.minimumRole = deviousPadlockModule.getBasePadlockMinimumRole(value, state.profile.minimumRole);
                    if (value !== BasePadlock.EXCLUSIVE) state.profile.memberNumbers = [];
                }
            },
            isDisabled: (value) => {
                if (state.mode === "edit-profile") return false;
                return (
                    !this.subscreen.canEdit() ||
                    !deviousPadlockModule.canUseBasePadlock(Player, state.targetCharacter, state.padlockSettings.owner, value)
                );
            }
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.additional_unlock_methods"),
            x: 80,
            y: 210,
            width: 400,
            height: 265,
            anchor: "bottom-right",
            withBackground: true,
            padding: 2
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.base_lock_description"),
            x: 510,
            y: 75,
            width: 510,
            height: 350,
            fontSize: 3,
            anchor: "bottom-right",
            withBackground: true,
            padding: 2
        })
    }

    public run(): void {
        this.subscreen.drawPolylineArrow({
            points: [
                {
                    x: 1500,
                    y: 540
                },
                {
                    x: 800,
                    y: 540
                }
            ]
        });
        this.subscreen.drawPolylineArrow({
            points: [
                {
                    x: 1700,
                    y: 500
                },
                {
                    x: 1700,
                    y: 430
                }
            ]
        });
        this.subscreen.drawPolylineArrow({
            points: [
                {
                    x: 950,
                    y: 900,
                },
                {
                    x: 800,
                    y: 900,
                }
            ]
        });
    }

    public unload(): void {

    }
}