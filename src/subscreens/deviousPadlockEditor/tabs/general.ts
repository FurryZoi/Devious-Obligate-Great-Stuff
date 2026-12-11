import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";
import { RemovePadlockMessageDto } from "dtos/removePadlockMessageDto";
import { cloneDeep } from "lodash-es";
import { hashCombination, unsyncItemGroups } from "modules/deviousPadlock";
import { modStorage, DeviousPadlockProfile, syncStorage } from "modules/storage";
import { getNickname } from "zois-core";
import { dialogsManager } from "zois-core/dialogs";
import { messagesManager } from "zois-core/messaging";
import { smartGetItemName } from "zois-core/wardrobe";
import { InspectPadlockModeState } from "..";

export class GeneralDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.general");
    }

    private keyDownListener: ((e: KeyboardEvent) => void) | null = null;
    private pincodeCombinationInputs: HTMLInputElement[] = [];

    private handleKeyDown(e: KeyboardEvent): void {
        if (this.pincodeCombinationInputs.length === 0) return;
        if (e.key === "Backspace") {
            const t = this.pincodeCombinationInputs.toReversed().find((w) => w.value !== "");
            if (t) {
                t.value = "";
                t.focus();
            }
            return e.preventDefault();
        }
        const emptyInput = this.pincodeCombinationInputs.find((w) => w.value === "");
        if (emptyInput) emptyInput.focus();
    }

    private async checkCombination(combinationElement: HTMLInputElement[] | HTMLInputElement) {
        const state = this.subscreen.state;
        if (state.mode === "edit-profile") return;
        if (Array.isArray(combinationElement)) {
            state.combinationToUnlock.value = combinationElement.map((e) => e.value).join("");
        } else state.combinationToUnlock.value = combinationElement.value;
        state.combinationToUnlock.isCorrect = await hashCombination(state.combinationToUnlock.value) === state.padlockSettings.combination?.hash;
        if (state.combinationToUnlock.isCorrect) {
            if (Array.isArray(combinationElement)) combinationElement.forEach((e) => e.style.setProperty("border-color", "green", "important"));
            else combinationElement.style.setProperty("border-color", "green", "important");
        } else {
            if (Array.isArray(combinationElement)) {
                combinationElement.forEach((e) => {
                    e.style.setProperty("border-color", "red", "important");
                    setTimeout(() => e.value = "", 500);
                });
                combinationElement[0].focus();
            } else {
                combinationElement.style.setProperty("border-color", "red", "important");
            }
        }

        document.querySelectorAll("button").forEach((b) => b.textContent === getText("common.save") && b.classList.toggle("zcDisabled", !this.subscreen.canEdit()));
        document.querySelectorAll("button").forEach((b) => b.textContent === getText("settings.devious_padlock_editor.remove_padlock") && b.classList.toggle("zcDisabled", !(state as InspectPadlockModeState).combinationToUnlock.isCorrect));
    }

    public load(): void {
        const state = this.subscreen.state;
        this.keyDownListener = this.handleKeyDown.bind(this);
        window.addEventListener("keydown", this.keyDownListener);
        // this.subscreen.createText({
        //     text: getText("settings.devious_padlock_editor.protected_from_cheats"),
        //     x: 100,
        //     y: 200,
        //     width: 500,
        //     withBackground: true,
        //     color: "red",
        //     padding: 2
        // }).style.textAlign = "center";

        if (state.mode === "inspect-padlock") {
            if (
                state.targetCharacter.IsPlayer() &&
                state.padlockSettings.owner === Player.MemberNumber &&
                !state.padlockSettings.selfBondage
            ) {
                this.subscreen.createButton({
                    text: "Self Bondage",
                    x: 100,
                    y: 200,
                    width: 500,
                    padding: 1,
                    onClick: () => {
                        const padlockSettings = modStorage.deviousPadlock!.itemGroups![state.groupName];
                        if (!padlockSettings) return;
                        padlockSettings.selfBondage = true;
                        syncStorage();
                        this.subscreen.exit();
                        if (Player.IsGagged()) {
                            messagesManager.sendAction(getText("chat.threw_key_to_padlock_into_inaccessible_place", {
                                memberName: CharacterNickname(Player),
                                itemName: smartGetItemName(InventoryGet(Player, state.groupName)!)
                            }));
                        } else {
                            messagesManager.sendAction(getText("chat.swallowed_key_to_padlock", {
                                memberName: CharacterNickname(Player),
                                itemName: smartGetItemName(InventoryGet(Player, state.groupName)!)
                            }));
                        }
                    }
                });
            }
        }

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.member_number_on_padlock") + " " + (state.mode === "inspect-padlock" ? state.padlockSettings.owner : Player.MemberNumber),
            width: 800,
            x: 100,
            y: 400
        });

        this.subscreen.createText({
            x: 100,
            y: 480,
            text: getText("settings.devious_padlock_editor.padlock_can_be_unlocked")
        }).style.fontWeight = "bold";

        this.subscreen.createText({
            x: 140,
            y: 540,
            width: 800,
            text: getText("settings.devious_padlock_editor.unlock_by_key_note")
        });

        this.subscreen.createText({
            x: 140,
            y: 730,
            width: 800,
            text: getText("settings.devious_padlock_editor.unlock_by_timer_note")
        });

        this.subscreen.createText({
            x: 140,
            y: 830,
            width: 800,
            text: getText("settings.devious_padlock_editor.unlock_by_code_note")
        });

        if (state.mode === "inspect-padlock") {
            this.subscreen.createButton({
                icon: "Icons/Copy.png",
                anchor: "bottom-right",
                x: 80,
                y: 210,
                width: 90,
                height: 90,
                tooltip: [{
                    text: getText("tooltips.export_profile"),
                }],
                onClick: async () => {
                    const result = await dialogsManager.prompt({
                        message: getText("dialogs.name_of_profile")
                    });
                    if (result === false || result.trim() === "") return;
                    modStorage.deviousPadlock ??= {};
                    modStorage.deviousPadlock.profiles ??= [];
                    const configIndex = modStorage.deviousPadlock.profiles.findIndex((c) => c.name === result);
                    if (configIndex !== -1 && (await dialogsManager.confirm({ message: getText("dialogs.confirm_profile_overwriting") })) === false) return;
                    const { owner, item, combination, ...rest } = cloneDeep((state as InspectPadlockModeState).padlockSettings);
                    const syncConfig: DeviousPadlockProfile = {
                        name: result,
                        ...rest
                    };
                    if (configIndex === -1) {
                        modStorage.deviousPadlock.profiles.push(syncConfig);
                    } else {
                        modStorage.deviousPadlock.profiles[configIndex] = syncConfig;
                    }
                    syncStorage();
                }
            });
        }

        if (state.mode === "inspect-padlock" && typeof state.padlockSettings.combination?.hash === "string") {
            this.subscreen.createText({
                text: getText("settings.devious_padlock_editor.enter_combination"),
                anchor: "top-right",
                x: 400,
                y: 220,
                width: 400,
            });

            if (state.padlockSettings.combination.type === "password") {
                const combination = this.subscreen.createInput({
                    anchor: "top-right",
                    x: 400,
                    y: 280,
                    width: 400,
                    padding: 2,
                    placeholder: state.padlockSettings.combination.type === "password" ? getText("settings.devious_padlock_editor.password_placeholder") : getText("settings.devious_padlock_editor.pin_placeholder"),
                    value: state.combinationToUnlock.value,
                    onInput: () => this.checkCombination(combination as HTMLInputElement)
                });
            } else {
                this.pincodeCombinationInputs = [];
                for (let i = 0; i < 6; i++) {
                    const input = this.subscreen.createInput({
                        anchor: "top-right",
                        x: 700 - i * 90,
                        y: 320,
                        padding: 1,
                        width: 60,
                        height: 80,
                        value: state.combinationToUnlock.value[i] ?? "",
                        onInput: () => {
                            if (input.value === "") return this.pincodeCombinationInputs[(i - 1) === -1 ? 0 : i - 1].focus();
                            if (!Number.isInteger(parseInt(input.value))) return input.value = "";
                            if (input.value.length > 1) return input.value = input.value[0];
                            const emptyInput = this.pincodeCombinationInputs.find((w) => w.value === "");
                            if (emptyInput) {
                                emptyInput.focus();
                            } else {
                                this.checkCombination(this.pincodeCombinationInputs);
                            }
                        }
                    });
                    input.setAttribute("maxlength", 1);
                    this.pincodeCombinationInputs.push(input as HTMLInputElement);
                }
            }

            this.subscreen.createButton({
                text: getText("settings.devious_padlock_editor.remove_padlock"),
                anchor: "top-right",
                x: 400,
                y: 450,
                width: 400,
                padding: 2,
                isDisabled: () => !state.combinationToUnlock.isCorrect,
                onClick: async () => {
                    const confirmation = await dialogsManager.confirm({
                        message: getText("dialogs.confirm_padlock_removing"),
                    });
                    if (!confirmation) return;
                    if (state.targetCharacter.IsPlayer()) {
                        if (state.combinationToUnlock.isCorrect) {
                            const itemName = smartGetItemName(InventoryGet(Player, state.groupName)!);
                            delete modStorage.deviousPadlock?.itemGroups?.[state.groupName];
                            unsyncItemGroups([state.groupName], false);
                            InventoryUnlock(Player, state.groupName);
                            ChatRoomCharacterUpdate(Player);
                            syncStorage();
                            messagesManager.sendAction(
                                `${getNickname(Player)} entered the correct combination and devious padlock was unlocked on <possessive> ${itemName}`
                            );
                            this.subscreen.exit();
                        }
                    } else {
                        messagesManager.sendPacket<RemovePadlockMessageDto>("removePadlock", {
                            groupName: state.groupName,
                            combination: state.combinationToUnlock.value
                        }, state.targetCharacter.MemberNumber);
                        this.subscreen.exit();
                    }
                }
            });
        }

        if (state.mode === "inspect-padlock" && state.padlockSettings.unlockTime !== undefined) {
            this.subscreen.createText({
                text: `${getText("settings.devious_padlock_editor.timer_expires_at")} ${new Date(state.padlockSettings.unlockTime).toUTCString()}`,
                x: 1200,
                y: 600,
                width: 650
            });
        }
    }

    public run(): void {

    }

    public unload(): void {
        if (this.keyDownListener) window.removeEventListener("keydown", this.keyDownListener);
    }
}