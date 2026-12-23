
import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";
import { BasePadlock, changePadlockSettings, createUnlockTimerPayload, deviousPadlockModule } from "modules/deviousPadlock";
import type { DeviousPadlockUpdatePayload } from "modules/deviousPadlock";
import { messagesManager } from "zois-core/messaging";
import { smartGetItemName } from "zois-core/wardrobe";
import { toastsManager } from "zois-core/toasts";
import { StyleModule } from "zois-core/shard-modules";

type UnlockTimerPayload = NonNullable<DeviousPadlockUpdatePayload["unlockTimer"]>;

const basePadlockNames = {
    [BasePadlock.EXCLUSIVE]: () => getText("settings.devious_padlock_editor.base_padlocks.exclusive_padlock"),
    [BasePadlock.LOVERS]: () => getText("settings.devious_padlock_editor.base_padlocks.lovers_padlock"),
    [BasePadlock.OWNER]: () => getText("settings.devious_padlock_editor.base_padlocks.owner_padlock")
};

export class LockingDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.locking");
    }

    private timerInterval: number | null = null;
    private timerDurationElement: HTMLParagraphElement | null = null;
    private selectedTimerType: UnlockTimerPayload["type"] = "real-time";
    private formatDuration(seconds: number): string {
        seconds = Math.max(0, Math.ceil(seconds));

        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const remainingSeconds = seconds % 60;

        return `${days}d ${hours}h ${minutes}m ${remainingSeconds}s`;
    }


    private getUnlockTimer(): UnlockTimerPayload | undefined {
        const state = this.subscreen.state;
        if (state.updatePayload.unlockTimer !== undefined) return state.updatePayload.unlockTimer ?? undefined;

        const timer = state.padlockSettings.unlockTimer;
        if (!timer) return undefined;

        const remainingSeconds = deviousPadlockModule.getPadlockUnlockTimerRemainingSeconds(state.targetCharacter, state.groupName);
        return remainingSeconds > 0 ? createUnlockTimerPayload(timer.type, remainingSeconds) : undefined;
    }

    private setUnlockTimer(timer: UnlockTimerPayload | undefined): void {
        const state = this.subscreen.state;

        state.updatePayload.unlockTimer = timer ?? null;
    }

    private getTimerRemainingSeconds(): number {
        return this.getUnlockTimer()?.duration ?? 0;
    }

    private updateTimerDuration(): void {
        if (!this.timerDurationElement) return;

        const timer = this.getUnlockTimer();

        if (!timer) {
            this.timerDurationElement.textContent = `Time remaining: ${getText("common.nothing")}`;
            return;
        }

        this.timerDurationElement.textContent = `Time remaining: ${this.formatDuration(this.getTimerRemainingSeconds())}`;
    }

    private stopTimerInterval(): void {
        if (this.timerInterval !== null) {
            clearInterval(this.timerInterval);
            this.timerInterval = null;
        }
    }

    private startTimerInterval(): void {
        this.stopTimerInterval();

        const state = this.subscreen.state;
        if (state.updatePayload.unlockTimer !== undefined || !this.getUnlockTimer()) return;

        this.timerInterval = window.setInterval(() => {
            const remainingSeconds = this.getTimerRemainingSeconds();

            this.updateTimerDuration();

            if (remainingSeconds <= 0) this.stopTimerInterval();
        }, 1000);
    }

    private markTimerChanged(): void {
        this.stopTimerInterval();
        this.updateTimerDuration();
    }

    public load(): void {
        const state = this.subscreen.state;
        const currentTimer = this.getUnlockTimer();

        if (currentTimer) this.selectedTimerType = currentTimer.type;

        const settingsContainer = this.subscreen.createFlexContainer({
            direction: "column",
            gap: 2,
            x: 100,
            y: 150,
            width: 900,
            height: 750,
            padding: 2,
            scroll: "y"
        });

        const descriptionsContainer = this.subscreen.createFlexContainer({
            direction: "column",
            gap: 2,
            x: 1100,
            y: 150,
            width: 800,
            height: 675,
            padding: 2,
            scroll: "y"
        });

        const getBaseLock = (): BasePadlock =>
            state.updatePayload.baseLock ?? state.padlockSettings.baseLock ?? BasePadlock.EXCLUSIVE;

        const setBaseLock = (value: BasePadlock): void => {
            state.updatePayload.baseLock = value;
            state.updatePayload.minimumRole = deviousPadlockModule.getBasePadlockMinimumRole(
                value,
                state.updatePayload.minimumRole ?? state.padlockSettings.minimumRole
            );

            if (value !== BasePadlock.EXCLUSIVE) {
                state.updatePayload.memberNumbers = [];
            }
        };

        this.subscreen.createText({
            text: `**${getText("settings.devious_padlock_editor.base_lock")}**`,
            parent: settingsContainer,
            modules: {
                base: [
                    new StyleModule({
                        width: "100%"
                    })
                ]
            }
        });

        this.subscreen.createSelect({
            options: Object.values(BasePadlock).map((value) => ({
                name: value,
                text: basePadlockNames[value]()
            })),
            currentOption: getBaseLock(),
            width: 850,
            parent: settingsContainer,
            isDisabled: () => {
                return !this.subscreen.canEdit() || !deviousPadlockModule.canUseBasePadlock(
                    Player,
                    state.targetCharacter,
                    state.padlockSettings.owner,
                    getBaseLock()
                );
            },
            onChange: (value) => setBaseLock(value as BasePadlock),
        });

        this.subscreen.createText({
            text: `**${getText("settings.devious_padlock_editor.combination")}**`,
            parent: settingsContainer,
            modules: {
                base: [
                    new StyleModule({
                        width: "100%"
                    })
                ]
            }
        });

        const getCombination = () => {
            if (state.updatePayload.lockCombination === null) return undefined;
            return state.updatePayload.lockCombination ?? {
                type: state.padlockSettings.combination?.type ?? "password",
                value: ""
            };
        };

        const getCombinationType = (): "pin-code" | "password" => getCombination()?.type ?? "password";

        const combinationTypeContainer = this.subscreen.createFlexContainer({
            alignItems: "center",
            gap: 2,
            width: 850,
            scroll: "none",
            parent: settingsContainer
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.type_label"),
            width: 100,
            parent: combinationTypeContainer
        });

        this.subscreen.createSelect({
            options: [
                {
                    name: "password",
                    text: getText("settings.devious_padlock_editor.password")
                },
                {
                    name: "pin-code",
                    text: getText("settings.devious_padlock_editor.pin_code")
                }
            ],
            currentOption: getCombinationType(),
            width: 740,
            parent: combinationTypeContainer,
            isDisabled: () => !this.subscreen.canEdit(),
            onChange: (value) => {
                const newType = value as "pin-code" | "password";

                state.updatePayload.lockCombination = {
                    type: newType,
                    value: combination.value
                };

                updateCombinationInputLimits();
            },
        });

        const combination = this.subscreen.createInput({
            placeholder: getText("settings.devious_padlock_editor.combination"),
            width: 850,
            padding: 2,
            parent: settingsContainer,
            value: state.updatePayload.lockCombination?.value ?? "",
            isDisabled: () => !this.subscreen.canEdit(),
            onInput: () => {
                if (getCombinationType() === "pin-code") {
                    combination.value = combination.value.replace(/\D/g, "").slice(0, 6);
                }

                state.updatePayload.lockCombination = {
                    type: getCombinationType(),
                    value: combination.value
                };
            }
        });

        const updateCombinationInputLimits = (): void => {
            const isPassword = getCombinationType() === "password";

            combination.setAttribute("maxlength", isPassword ? "25" : "6");
            combination.setAttribute("minlength", isPassword ? "1" : "6");

            if (!isPassword) {
                combination.value = combination.value.replace(/\D/g, "").slice(0, 6);
            }

            if (state.updatePayload.lockCombination) {
                state.updatePayload.lockCombination.value = combination.value;
            }
        };

        updateCombinationInputLimits();

        this.subscreen.createButton({
            text: getText("common.reset"),
            width: 850,
            padding: 2,
            parent: settingsContainer,
            isDisabled: () => !this.subscreen.canEdit(),
            onClick: () => {
                state.updatePayload.lockCombination = null;

                combination.value = "";
                updateCombinationInputLimits();

                toastsManager.success({
                    message: getText("toasts.combination_reset"),
                    duration: 3500
                });
            }
        });

        this.subscreen.createText({
            text: `**${getText("settings.devious_padlock_editor.unlock_timer")}**`,
            parent: settingsContainer,
            modules: {
                base: [
                    new StyleModule({
                        width: "100%"
                    })
                ]
            }
        });

        const timerTypeContainer = this.subscreen.createFlexContainer({
            direction: "row",
            alignItems: "center",
            gap: 2,
            width: 850,
            scroll: "none",
            parent: settingsContainer
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.timer_type"),
            width: 240,
            parent: timerTypeContainer
        });

        this.subscreen.createSelect({
            options: [
                {
                    name: "online",
                    text: "Online"
                },
                {
                    name: "real-time",
                    text: "Real-time"
                }
            ],
            currentOption: this.selectedTimerType,
            width: 700,
            parent: timerTypeContainer,
            isDisabled: () => !this.subscreen.canEdit(),
            onChange: (value) => {
                const timer = this.getUnlockTimer();
                const remainingSeconds = this.getTimerRemainingSeconds();

                this.selectedTimerType = value as UnlockTimerPayload["type"];

                if (timer && remainingSeconds > 0) {
                    this.setUnlockTimer(createUnlockTimerPayload(
                        this.selectedTimerType,
                        remainingSeconds
                    ));

                    this.markTimerChanged();
                }

                this.updateTimerDuration();
            },
        });

        this.timerDurationElement = this.subscreen.createText({
            text: "",
            width: 850,
            parent: settingsContainer
        });

        this.updateTimerDuration();

        const changeTimerRemaining = (amount: number): void => {
            const currentRemaining = this.getTimerRemainingSeconds();
            const nextRemaining = Math.max(0, currentRemaining + amount);

            if (nextRemaining === 0) {
                this.setUnlockTimer(undefined);
            } else {
                this.setUnlockTimer(createUnlockTimerPayload(
                    this.selectedTimerType,
                    nextRemaining
                ));
            }

            this.markTimerChanged();
        };

        const timerButtonsContainer = this.subscreen.createGridContainer({
            templateColumns: "1fr 1fr",
            templateRows: "repeat(3, 1fr)",
            gap: 2,
            width: 850,
            parent: settingsContainer
        });

        const timerButtons = [
            { text: "-1m", amount: -60 },
            { text: "+1m", amount: 60 },
            { text: "-1h", amount: -3600 },
            { text: "+1h", amount: 3600 },
            { text: "-1d", amount: -86400 },
            { text: "+1d", amount: 86400 }
        ];

        timerButtons.forEach((button) => {
            this.subscreen.createButton({
                text: button.text,
                width: 410,
                height: 65,
                padding: 1,
                parent: timerButtonsContainer,
                isDisabled: () => !this.subscreen.canEdit() || (
                    button.amount < 0 && this.getTimerRemainingSeconds() === 0
                ),
                onClick: () => changeTimerRemaining(button.amount)
            });
        });

        this.subscreen.createButton({
            text: getText("common.reset"),
            width: 850,
            padding: 2,
            parent: settingsContainer,
            isDisabled: () => !this.subscreen.canEdit() || !this.getUnlockTimer(),
            onClick: () => {
                this.setUnlockTimer(undefined);
                this.markTimerChanged();

                toastsManager.success({
                    message: getText("toasts.timer_reset"),
                    duration: 3500
                });
            }
        });

        if (
            state.targetCharacter.IsPlayer() &&
            state.padlockSettings.owner === Player.MemberNumber &&
            !state.padlockSettings.selfBondage
        ) {
            this.subscreen.createText({
                text: `**${getText("settings.devious_padlock_editor.self_bondage")}**`,
                parent: settingsContainer,
                modules: {
                    base: [
                        new StyleModule({
                            width: "100%"
                        })
                    ]
                }
            });

            this.subscreen.createText({
                text: getText("settings.devious_padlock_editor.self_bondage_warning"),
                width: 850,
                padding: 1,
                parent: settingsContainer
            });

            this.subscreen.createButton({
                text: getText("settings.devious_padlock_editor.self_bondage"),
                width: 850,
                padding: 2,
                parent: settingsContainer,
                onClick: async () => {
                    await changePadlockSettings(state.groupName, { selfBondage: true });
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

        this.subscreen.createText({
            text: `**${getText("settings.devious_padlock_editor.base_lock")}**`,
            width: 750,
            parent: descriptionsContainer
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.base_lock_description"),
            width: 750,
            parent: descriptionsContainer
        });

        this.subscreen.createText({
            text: `**${getText("settings.devious_padlock_editor.combination")}**`,
            width: 750,
            parent: descriptionsContainer
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.combination_description"),
            width: 750,
            parent: descriptionsContainer
        });

        this.subscreen.createText({
            text: `**${getText("settings.devious_padlock_editor.unlock_timer")}**`,
            width: 750,
            parent: descriptionsContainer
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.unlock_timer_description"),
            width: 750,
            parent: descriptionsContainer
        });

        this.startTimerInterval();
    }

    public run(): void {

    }

    public unload(): void {
        this.stopTimerInterval();
        this.timerDurationElement = null;
    }
}