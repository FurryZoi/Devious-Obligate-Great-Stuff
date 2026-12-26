import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";
import { RemoveDeviousPadlockMessageDto } from "dtos/removeDeviousPadlockMessage";
import { deviousPadlockModule, hashCombination, removePadlockFromStorage } from "modules/deviousPadlock";
import { getNickname } from "zois-core";
import { dialogsManager } from "zois-core/dialogs";
import { messagesManager } from "zois-core/messaging";
import { smartGetItemName } from "zois-core/wardrobe";
import { DeviousPadlockEditorState } from "..";
import { StyleModule } from "zois-core/shard-modules";
import { logger } from "zois-core/logging";

export class GeneralDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.general");
    }

    private keyDownListener: ((e: KeyboardEvent) => void) | null = null;
    private pincodeCombinationInputs: HTMLInputElement[] = [];
    private onlineWearTimeInterval: number | null = null;
    private onlineWearTimeElement: HTMLParagraphElement | null = null;
    private unlockTimerElement: HTMLParagraphElement | null = null;

    private formatDuration(seconds: number): string {
        seconds = Math.max(0, Math.ceil(seconds));
        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const remainingSeconds = seconds % 60;
        return `${days}d ${hours}h ${minutes}m ${remainingSeconds}s`;
    }

    private getOnlineWearTime(state: DeviousPadlockEditorState): number {
        return deviousPadlockModule.getPadlockSettings(state.targetCharacter, state.groupName)?.onlineWearTime
            ?? state.padlockSettings.onlineWearTime
            ?? 0;
    }

    private updateOnlineWearTime(state: DeviousPadlockEditorState): void {
        if (this.onlineWearTimeElement) {
            this.onlineWearTimeElement.textContent = `${getText("settings.devious_padlock_editor.online_wear_time")} ${this.formatDuration(this.getOnlineWearTime(state))}`;
        }
    }

    private updateUnlockTimer(state: DeviousPadlockEditorState): void {
        if (!this.unlockTimerElement) return;
        const timer = state.padlockSettings.unlockTimer;
        if (!timer) {
            this.unlockTimerElement.textContent = `${getText("settings.devious_padlock_editor.unlock_timer")}: ${getText("settings.devious_padlock_editor.not_set")}`;
            return;
        }

        const remainingSeconds = deviousPadlockModule.getPadlockUnlockTimerRemainingSeconds(state.targetCharacter, state.groupName);
        const timerType = timer.type === "online" ? "Online" : "Real-time";
        this.unlockTimerElement.textContent = `${getText("settings.devious_padlock_editor.unlock_timer")}: ${timerType} — ${(!!state.padlockSettings.hideUnlockTimer && state.targetCharacter.IsPlayer()) ? "?" : this.formatDuration(remainingSeconds)}`;
    }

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
        const combination = Array.isArray(combinationElement)
            ? combinationElement.map((e) => e.value).join("")
            : combinationElement.value;
        state.updatePayload.unlockCombination = combination;
        state.isUnlockCombinationCorrect = await hashCombination(combination) === state.padlockSettings.combination?.hash;
        if (state.isUnlockCombinationCorrect) {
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
        document.querySelectorAll("button").forEach((b) => b.textContent === getText("settings.devious_padlock_editor.remove_padlock") && b.classList.toggle("zcDisabled", !(state as DeviousPadlockEditorState).isUnlockCombinationCorrect));
    }

    public load(): void {
        const state = this.subscreen.state;
        this.keyDownListener = this.handleKeyDown.bind(this);
        window.addEventListener("keydown", this.keyDownListener);

        const infoContainer = this.subscreen.createFlexContainer({
            direction: "column",
            gap: 2,
            x: 100,
            y: 200,
            width: 800,
            height: 350,
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.member_number_on_padlock") + " " + state.padlockSettings.owner,
            parent: infoContainer,
            modules: {
                base: [
                    new StyleModule({
                        width: "100%"
                    })
                ]
            }
        });

        this.subscreen.createText({
            text: `${getText("settings.devious_padlock_editor.added_at")} ${new Date(state.padlockSettings.createdAt).toLocaleString()}`,
            parent: infoContainer,
            modules: {
                base: [
                    new StyleModule({
                        width: "100%"
                    })
                ]
            }
        });

        this.onlineWearTimeElement = this.subscreen.createText({
            text: "",
            parent: infoContainer,
            modules: {
                base: [
                    new StyleModule({
                        width: "100%"
                    })
                ]
            }
        });

        this.updateOnlineWearTime(state);
        this.onlineWearTimeInterval = window.setInterval(() => {
            this.updateOnlineWearTime(state);
            this.updateUnlockTimer(state);
        }, 1000);

        this.unlockTimerElement = this.subscreen.createText({
            text: "",
            parent: infoContainer,
            modules: {
                base: [
                    new StyleModule({
                        width: "100%"
                    })
                ]
            }
        });
        this.updateUnlockTimer(state);


        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.self_bondage") + ": " + (state.padlockSettings.selfBondage ? getText("common.yes") : getText("common.no")),
            parent: infoContainer,
            modules: {
                base: [
                    new StyleModule({
                        width: "100%"
                    })
                ]
            }
        });

        this.subscreen.createText({
            anchor: "top-right",
            x: 200,
            y: 160,
            width: 800,
            text: getText("settings.devious_padlock_editor.logs"),
            padding: 1,
            modules: {
                base: [
                    new StyleModule({
                        fontWeight: "bold"
                    })
                ]
            }
        });

        const logsContainer = this.subscreen.createFlexContainer({
            direction: "column",
            gap: 2,
            anchor: "top-right",
            x: 200,
            y: 250,
            width: 800,
            height: 550,
        });

        if ((state.padlockSettings.logs ?? []).length === 0) {
            this.subscreen.createText({
                text: getText("settings.devious_padlock_editor.logs_empty"),
                width: 800,
                padding: 3,
                parent: logsContainer,
                modules: {
                    base: [
                        new StyleModule({
                            textAlign: "center"
                        })
                    ]
                }
            });
        }

        for (const log of state.padlockSettings.logs ?? []) {
            this.subscreen.createText({
                text: `**[${new Date(log.createdAt).toLocaleString()}]:** ` + log.text,
                width: 800,
                padding: 1,
                parent: logsContainer,
                withBackground: true
            });
        }

        if (typeof state.padlockSettings.combination?.hash === "string") {
            const combinationContainer = this.subscreen.createFlexContainer({
                direction: "column",
                gap: 2,
                x: 100,
                y: 650,
                width: 800,
                height: 300,
            });

            this.subscreen.createText({
                text: getText("settings.devious_padlock_editor.enter_combination"),
                parent: combinationContainer
            });

            if (state.padlockSettings.combination.type === "password") {
                const combination = this.subscreen.createInput({
                    parent: combinationContainer,
                    padding: 2,
                    placeholder: getText("settings.devious_padlock_editor.password"),
                    value: (state.updatePayload.unlockCombination ?? ""),
                    modules: {
                        base: [
                            new StyleModule({
                                width: "100%"
                            })
                        ]
                    },
                    onInput: () => this.checkCombination(combination as HTMLInputElement)
                });
            } else {
                const pincodeInputsContainer = this.subscreen.createFlexContainer({
                    direction: "row",
                    gap: 2,
                    parent: combinationContainer,
                    modules: {
                        base: [
                            new StyleModule({
                                width: "100%"
                            })
                        ]
                    }
                });

                this.pincodeCombinationInputs = [];
                for (let i = 0; i < 6; i++) {
                    const input = this.subscreen.createInput({
                        parent: pincodeInputsContainer,
                        padding: 1.5,
                        width: 60,
                        height: 80,
                        value: (state.updatePayload.unlockCombination ?? "")[i] ?? "",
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
                    input.setAttribute("maxlength", "1");
                    this.pincodeCombinationInputs.push(input as HTMLInputElement);
                }
            }

            this.subscreen.createButton({
                text: getText("settings.devious_padlock_editor.remove_padlock"),
                parent: combinationContainer,
                padding: 2,
                isDisabled: () => !state.isUnlockCombinationCorrect,
                onClick: async () => {
                    const confirmation = await dialogsManager.confirm({
                        message: getText("dialogs.confirm_padlock_removing"),
                    });
                    if (!confirmation) return;
                    if (state.targetCharacter.IsPlayer()) {
                        if (state.isUnlockCombinationCorrect) {
                            const itemName = smartGetItemName(InventoryGet(Player, state.groupName)!);
                            removePadlockFromStorage(state.groupName);
                            InventoryUnlock(Player, state.groupName);
                            ChatRoomCharacterUpdate(Player);
                            messagesManager.sendAction(
                                `${getNickname(Player)} entered the correct combination and devious padlock was unlocked on <possessive> ${itemName}`
                            );
                            this.subscreen.exit();
                        }
                    } else {
                        messagesManager.sendPacket<RemoveDeviousPadlockMessageDto>("removeDeviousPadlock", {
                            groupName: state.groupName,
                            combination: (state.updatePayload.unlockCombination ?? "")
                        }, state.targetCharacter.MemberNumber);
                        this.subscreen.exit();
                    }
                },
                modules: {
                    base: [
                        new StyleModule({
                            width: "100%"
                        })
                    ]
                },
            });
        }
    }

    public run(): void {

    }

    public unload(): void {
        if (this.keyDownListener) window.removeEventListener("keydown", this.keyDownListener);
        if (this.onlineWearTimeInterval !== null) {
            clearInterval(this.onlineWearTimeInterval);
            this.onlineWearTimeInterval = null;
        }
        this.unlockTimerElement = null;
    }
}
