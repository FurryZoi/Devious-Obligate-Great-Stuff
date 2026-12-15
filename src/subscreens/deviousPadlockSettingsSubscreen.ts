import { BaseSubscreen } from "zois-core/ui";
import { modStorage, DeviousPadlockProfile, syncStorage, type SavedItem } from "modules/storage";
import {
    announceSyncedPadlocks,
    BasePadlock,
    basePadlockMinimumRole,
    canDirectUnlockPadlock,
    canManageMemberNumbers,
    canSetKeyHolderMinimumRole,
    canUnlockPadlock,
    canUseBasePadlock,
    changePadlockSettings,
    DeviousPadlockSettings,
    DeviousPadlockUpdateData,
    getPadlockSettings,
    hashCombination,
    isDeviousLock,
    isItemGroupSyncedWithConfig,
    isMultiStepUnlockActive,
    isPlayerCurrentlyBlind,
    KeyHolderMinimumRole,
    MAX_COMBINATION_HINT_LENGTH,
    runDogsInternalAction,
    SyncablePadlockConfig,
    syncPadlockConfigurationWithItemGroups,
    unsyncItemGroups,
    validatePadlockSettingsUpdate
} from "src/modules/deviousPadlock";
import { toastsManager } from "zois-core/toasts";
import { dialogsManager } from "zois-core/dialogs";
import { messagesManager } from "zois-core/messaging";
import { getNickname } from "zois-core";
import { smartGetItemName } from "zois-core/wardrobe";
import { StyleModule } from "zois-core/shard-modules";
import { cloneDeep } from "lodash-es";
import { SyncPadlockMessageDto } from "dto/syncPadlockMessageDto";
import { logger } from "zois-core/logging";
import { getText } from "zois-core/localization";
import { RemovePadlockMessageDto } from "src/dto/removePadlockMessageDto";
import { UpdatePadlockMessageDto } from "src/dto/updatePadlockMessageDto";

interface InspectPadlock {
    mode: "inspect-padlock"
    itemGroup: AssetItemGroup
    target: Character
}

interface EditSyncConfig {
    mode: "edit-sync-config"
    syncConfig: DeviousPadlockProfile
}

enum ZoneBorderColor {
    SYNCED = "#0066ffff",
    CAN_BE_SYNCED = "#00FF7F",
    TO_SYNC = "#00C9D5",
    LIMITED = "#ff0000ff"
}

enum ZoneFillColor {
    SYNCED = "#0066ff2a",
    CAN_BE_SYNCED = "#99ffcc50",
    TO_SYNC = "#a2faff3f",
    LIMITED = "#ff00002a"
}

const basePadlockNames = {
    [BasePadlock.EXCLUSIVE]: () => getText("settings.devious_padlock_editor.base_padlocks.exclusive_padlock"),
    [BasePadlock.LOVERS]: () => getText("settings.devious_padlock_editor.base_padlocks.lovers_padlock"),
    [BasePadlock.OWNER]: () => getText("settings.devious_padlock_editor.base_padlocks.owner_padlock")
};

const minimumRolesNames = {
    [KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER]: () => getText("common.minimum_roles.public"),
    [KeyHolderMinimumRole.FRIEND]: () => getText("common.minimum_roles.friend"),
    [KeyHolderMinimumRole.WHITELIST]: () => getText("common.minimum_roles.whitelist"),
    [KeyHolderMinimumRole.FAMILY]: () => getText("common.minimum_roles.family"),
    [KeyHolderMinimumRole.LOVER]: () => getText("common.minimum_roles.lover"),
    [KeyHolderMinimumRole.OWNER]: () => getText("common.minimum_roles.owner")
};

export class DeviousPadlockSettingsSubscreen extends BaseSubscreen {
    public get name() {
        return "";
    }

    private padlockSettings!: Omit<DeviousPadlockSettings, "item"> & { item: SavedItem | null };
    private combinationToUnlock: {
        isCorrect: boolean | null
        value: string
    };
    private combinationToLock!: {
        wasChanged: boolean
        type: "PIN-Code" | "password"
        value: string
    };
    private target!: Character;
    private itemGroupName!: AssetGroupItemName;
    private pincodeCombinationInputs: HTMLInputElement[] = [];
    private syncTabCanvasCharacter!: Character;
    private saveButtonElement!: HTMLButtonElement;
    private zoneNamesToSync: AssetGroupItemName[] = [];
    private syncingSelectedProfile!: {
        settings?: DeviousPadlockProfile
        padlockSettings: SyncablePadlockConfig
    };
    private syncingSelectedProfileName!: string;
    private mode: InspectPadlock["mode"] | EditSyncConfig["mode"];
    private currentSyncConfigName!: string;
    private generalKeyDownListener: ((e: KeyboardEvent) => void) | null = null;
    private syncingClickListener: ((e: MouseEvent) => void) | null = null;
    private activeTabResizeListener: (() => void) | null = null;
    private memberNumberInputElement: HTMLInputElement | null = null;

    private clearActiveTabResizeListener(): void {
        if (this.activeTabResizeListener) {
            window.removeEventListener("resize", this.activeTabResizeListener);
            this.activeTabResizeListener = null;
        }
    }

    private canEdit = (): boolean => {
        if (this.mode === "edit-sync-config" || this.itemGroupName === undefined) return true;
        if (canDirectUnlockPadlock(this.itemGroupName, Player, this.target)) return true;
        if (isMultiStepUnlockActive(this.padlockSettings)) {
            return (
                canUnlockPadlock(this.itemGroupName, Player, this.target) &&
                this.combinationToUnlock.isCorrect === true
            );
        }
        return this.combinationToUnlock.isCorrect === true;
    };

    private canRemoveWithCombination = (): boolean => {
        if (!this.combinationToUnlock.isCorrect) return false;
        if (isMultiStepUnlockActive(this.padlockSettings)) {
            return canUnlockPadlock(this.itemGroupName, Player, this.target);
        }
        return true;
    };

    // Member Numbers can be edited on ALL Base Locks, but only by the lock owner (or wearer's Owner on OwnerPadlock).
    private canEditMemberNumbers = () =>
        this.mode === "edit-sync-config" ||
        (
            Boolean(this.canEdit()) &&
            canManageMemberNumbers(Player, this.target, this.padlockSettings.owner, this.padlockSettings.baseLock)
        );

    private commitPendingMemberNumbers(): void {
        if (!this.memberNumberInputElement || !this.canEditMemberNumbers()) return;
        const raw = this.memberNumberInputElement.value.trim();
        if (!raw) return;

        const parts = raw.split(/[\s,;]+/).filter(Boolean);
        const current = new Set<number>(this.padlockSettings.memberNumbers ?? []);
        let addedAny = false;
        for (const part of parts) {
            if (/^\d+$/.test(part)) {
                const num = Number.parseInt(part, 10);
                if (Number.isInteger(num) && num >= 0) {
                    current.add(num);
                    addedAny = true;
                }
            }
        }
        if (addedAny) {
            this.padlockSettings.memberNumbers = [...current];
            this.memberNumberInputElement.value = "";
        }
    }

    private buildCleanUpdateData(): DeviousPadlockUpdateData {
        this.commitPendingMemberNumbers();
        const data: DeviousPadlockUpdateData = {
            baseLock: this.padlockSettings.baseLock,
            minimumRole: this.padlockSettings.minimumRole,
            note: this.padlockSettings.note,
            preventCheatCommands: this.padlockSettings.preventCheatCommands,
            preventCheatButtons: this.padlockSettings.preventCheatButtons,
            unlockTime: this.padlockSettings.unlockTime,
            removeItemOnTimerExpire: Boolean(this.padlockSettings.removeItemOnTimerExpire),
            combinationHint: this.padlockSettings.combinationHint ?? "",
            multiStepUnlock: Boolean(this.padlockSettings.multiStepUnlock),
            combinationToUnlock: this.combinationToUnlock.value || undefined,
            combinationToLock: this.combinationToLock.wasChanged ? {
                type: this.combinationToLock.type,
                value: this.combinationToLock.value
            } : undefined
        };
        if (this.canEditMemberNumbers()) {
            data.memberNumbers = [...(this.padlockSettings.memberNumbers ?? [])];
        }
        return data;
    }

    private generalKeyDown(e: KeyboardEvent): void {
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

    private syncingClick(_e: MouseEvent): void {
        for (const group of AssetGroup) {
            if (!Array.isArray(group.Zone) || group.Zone.length === 0) continue;
            const groupItem = InventoryGet(this.target, group.Name);
            if (!groupItem) continue;
            if (!group.IsItem()) continue;
            if (!isDeviousLock(groupItem, this.target)) continue;
            const canSyncZone =
                canDirectUnlockPadlock(group.Name, Player, this.target) ||
                (group.Name === this.itemGroupName && this.canEdit());
            if (!canSyncZone) continue;
            if (
                this.syncingSelectedProfile?.padlockSettings?.baseLock !== undefined &&
                !canUseBasePadlock(Player, this.target, this.padlockSettings.owner, this.syncingSelectedProfile.padlockSettings.baseLock)
            ) continue;
            if (
                this.syncingSelectedProfile?.padlockSettings?.minimumRole !== undefined &&
                !canSetKeyHolderMinimumRole(Player, this.target, this.syncingSelectedProfile.padlockSettings.minimumRole)
            ) continue;

            // Match DrawCharacter / DrawAssetGroupZone coordinates (x: 1550, y: 125, zoom: 0.85) across all zone rects
            const clickedZone = group.Zone.some((zone) =>
                DialogClickedInZone(
                    this.syncTabCanvasCharacter,
                    zone,
                    0.85,
                    1550,
                    125,
                    this.syncTabCanvasCharacter.HeightRatio
                )
            );
            if (clickedZone) {
                if (this.zoneNamesToSync.includes(group.Name)) {
                    this.zoneNamesToSync.splice(this.zoneNamesToSync.indexOf(group.Name), 1);
                } else {
                    this.zoneNamesToSync.push(group.Name);
                }
            }
        }
    }

    private async checkCombination(combinationElement: HTMLInputElement[] | HTMLInputElement) {
        if (Array.isArray(combinationElement)) {
            this.combinationToUnlock.value = combinationElement.map((e) => e.value).join("");
        } else this.combinationToUnlock.value = combinationElement.value;
        this.combinationToUnlock.isCorrect = await hashCombination(this.combinationToUnlock.value) === this.padlockSettings.combination?.hash;
        if (this.combinationToUnlock.isCorrect) {
            const missingMultiStepPerm =
                isMultiStepUnlockActive(this.padlockSettings) &&
                !canUnlockPadlock(this.itemGroupName, Player, this.target);
            const borderColor = missingMultiStepPerm ? "#d97706" : "green";
            if (Array.isArray(combinationElement)) combinationElement.forEach((e) => e.style.setProperty("border-color", borderColor, "important"));
            else combinationElement.style.setProperty("border-color", borderColor, "important");

            if (missingMultiStepPerm) {
                toastsManager.error({
                    message: "Code is correct, but Multi-Step Unlock also requires unlock permission.",
                    duration: 4000
                });
            } else {
                toastsManager.success({
                    message: getText("toasts.correct_combination"),
                    duration: 3000
                });
            }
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

        document.querySelectorAll("button").forEach((b) => b.textContent === getText("common.save") && b.classList.toggle("zcDisabled", !this.canEdit()));
        document.querySelectorAll("button").forEach((b) => b.textContent === getText("settings.devious_padlock_editor.remove_padlock") && b.classList.toggle("zcDisabled", !this.canRemoveWithCombination()));
    }

    private renderMemberNumbersEditor(container: HTMLElement): void {
        const isLockedDisabled = !this.canEditMemberNumbers();

        container.innerHTML = "";
        container.style.display = "flex";
        container.style.flexDirection = "column";
        container.style.boxSizing = "border-box";
        container.style.background = isLockedDisabled ? "#f3f4f6" : "#ffffff";
        container.style.border = "2px solid #1f2937";
        container.style.padding = "12px";
        container.style.gap = "8px";
        container.style.overflow = "hidden";
        container.style.fontFamily = CommonGetFontName();

        // Header row
        const headerRow = document.createElement("div");
        headerRow.style.display = "flex";
        headerRow.style.alignItems = "center";
        headerRow.style.justifyContent = "space-between";
        headerRow.style.gap = "8px";

        const titleEl = document.createElement("div");
        titleEl.textContent = getText("settings.devious_padlock_editor.member_numbers");
        titleEl.style.fontWeight = "bold";
        titleEl.style.fontSize = "0.95em";
        titleEl.style.color = "#111827";

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.textContent = "Clear All";
        clearBtn.disabled = isLockedDisabled || (this.padlockSettings.memberNumbers?.length ?? 0) === 0;
        clearBtn.style.padding = "4px 10px";
        clearBtn.style.border = "1px solid #374151";
        clearBtn.style.borderRadius = "4px";
        clearBtn.style.background = clearBtn.disabled ? "#e5e7eb" : "#1f2937";
        clearBtn.style.color = clearBtn.disabled ? "#9ca3af" : "#ffffff";
        clearBtn.style.cursor = clearBtn.disabled ? "not-allowed" : "pointer";
        clearBtn.style.fontSize = "0.8em";
        clearBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isLockedDisabled) return;
            this.padlockSettings.memberNumbers = [];
            this.renderMemberNumbersEditor(container);
        });

        headerRow.appendChild(titleEl);
        headerRow.appendChild(clearBtn);
        container.appendChild(headerRow);

        // Input + Add button row
        const inputRow = document.createElement("div");
        inputRow.style.display = "flex";
        inputRow.style.gap = "8px";
        inputRow.style.alignItems = "center";

        const input = document.createElement("input");
        input.type = "text";
        input.inputMode = "numeric";
        input.placeholder = isLockedDisabled
            ? "Only the lock owner can edit member numbers"
            : "Enter member number(s) and press Enter...";
        input.disabled = isLockedDisabled;
        input.style.flex = "1";
        input.style.minWidth = "0";
        input.style.padding = "8px 10px";
        input.style.border = "1.5px solid #374151";
        input.style.borderRadius = "4px";
        input.style.fontSize = "0.9em";
        input.style.background = isLockedDisabled ? "#e5e7eb" : "#ffffff";
        input.style.color = "#111827";
        input.style.outline = "none";

        this.memberNumberInputElement = input;

        const addNumbersFromInput = () => {
            if (isLockedDisabled) return;
            const raw = input.value.trim();
            if (!raw) return;

            const parts = raw.split(/[\s,;]+/).filter(Boolean);
            const current = new Set<number>(this.padlockSettings.memberNumbers ?? []);
            let invalidFound = false;

            for (const part of parts) {
                if (/^\d+$/.test(part)) {
                    const num = Number.parseInt(part, 10);
                    if (Number.isInteger(num) && num >= 0) {
                        current.add(num);
                    }
                } else {
                    invalidFound = true;
                }
            }

            if (invalidFound) {
                toastsManager.error({
                    message: "Please enter valid numeric member numbers only.",
                    duration: 2500
                });
                return;
            }

            this.padlockSettings.memberNumbers = [...current];
            input.value = "";
            this.renderMemberNumbersEditor(container);
            this.memberNumberInputElement?.focus();
        };

        // Prevent Bondage Club's global keyboard listeners from swallowing keystrokes
        const stopKeys = (e: KeyboardEvent) => {
            e.stopPropagation();
            if (e.type === "keydown" && e.key === "Enter") {
                e.preventDefault();
                addNumbersFromInput();
            }
        };
        input.addEventListener("keydown", stopKeys);
        input.addEventListener("keypress", stopKeys);
        input.addEventListener("keyup", stopKeys);
        input.addEventListener("input", () => {
            const sanitized = input.value.replace(/[^\d\s,;]/g, "");
            if (sanitized !== input.value) {
                input.value = sanitized;
            }
        });

        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.textContent = "Add";
        addBtn.disabled = isLockedDisabled;
        addBtn.style.padding = "8px 16px";
        addBtn.style.border = "1.5px solid #111827";
        addBtn.style.borderRadius = "4px";
        addBtn.style.background = isLockedDisabled ? "#d1d5db" : "#111827";
        addBtn.style.color = isLockedDisabled ? "#6b7280" : "#ffffff";
        addBtn.style.fontWeight = "bold";
        addBtn.style.cursor = isLockedDisabled ? "not-allowed" : "pointer";
        addBtn.style.fontSize = "0.9em";
        addBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            addNumbersFromInput();
        });

        inputRow.appendChild(input);
        inputRow.appendChild(addBtn);
        container.appendChild(inputRow);

        // Added Member Numbers chips box
        const listEl = document.createElement("div");
        listEl.style.flex = "1";
        listEl.style.minHeight = "90px";
        listEl.style.overflowY = "auto";
        listEl.style.display = "flex";
        listEl.style.flexWrap = "wrap";
        listEl.style.alignContent = "flex-start";
        listEl.style.gap = "8px";
        listEl.style.padding = "6px";
        listEl.style.border = "1px solid #d1d5db";
        listEl.style.borderRadius = "4px";
        listEl.style.background = isLockedDisabled ? "#e5e7eb" : "#f9fafb";

        const numbers = this.padlockSettings.memberNumbers ?? [];
        if (numbers.length === 0) {
            const emptyEl = document.createElement("div");
            emptyEl.textContent = isLockedDisabled
                ? "Only the lock owner can edit member numbers."
                : "No member numbers added yet.";
            emptyEl.style.color = "#6b7280";
            emptyEl.style.fontSize = "0.85em";
            emptyEl.style.padding = "4px";
            listEl.appendChild(emptyEl);
        } else {
            for (const memberNum of numbers) {
                const chip = document.createElement("div");
                chip.style.display = "inline-flex";
                chip.style.alignItems = "center";
                chip.style.gap = "6px";
                chip.style.padding = "4px 10px";
                chip.style.borderRadius = "999px";
                chip.style.background = "#1f2937";
                chip.style.color = "#ffffff";
                chip.style.fontSize = "0.85em";

                const roomChar = Array.isArray(ChatRoomCharacter)
                    ? ChatRoomCharacter.find((c) => c.MemberNumber === memberNum)
                    : undefined;
                const label = document.createElement("span");
                label.textContent = roomChar ? `${memberNum} (${getNickname(roomChar)})` : String(memberNum);
                chip.appendChild(label);

                if (!isLockedDisabled) {
                    const removeBtn = document.createElement("button");
                    removeBtn.type = "button";
                    removeBtn.textContent = "×";
                    removeBtn.title = `Remove ${memberNum}`;
                    removeBtn.style.border = "none";
                    removeBtn.style.background = "transparent";
                    removeBtn.style.color = "#fca5a5";
                    removeBtn.style.fontWeight = "bold";
                    removeBtn.style.fontSize = "1.1em";
                    removeBtn.style.lineHeight = "1";
                    removeBtn.style.cursor = "pointer";
                    removeBtn.style.padding = "0 2px";
                    removeBtn.addEventListener("click", (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        this.padlockSettings.memberNumbers = (this.padlockSettings.memberNumbers ?? []).filter((n) => n !== memberNum);
                        this.renderMemberNumbersEditor(container);
                    });
                    chip.appendChild(removeBtn);
                }

                listEl.appendChild(chip);
            }
        }

        container.appendChild(listEl);

        // Quick-select list of players currently in the chat room
        const roomHeader = document.createElement("div");
        roomHeader.style.display = "flex";
        roomHeader.style.alignItems = "center";
        roomHeader.style.justifyContent = "space-between";
        roomHeader.style.fontSize = "0.82em";
        roomHeader.style.fontWeight = "bold";
        roomHeader.style.color = "#374151";
        roomHeader.style.marginTop = "2px";
        roomHeader.textContent = isLockedDisabled
            ? "Players in room:"
            : "Players in room (click to add/remove):";
        container.appendChild(roomHeader);

        const roomBox = document.createElement("div");
        roomBox.style.maxHeight = "145px";
        roomBox.style.minHeight = "68px";
        roomBox.style.overflowY = "auto";
        roomBox.style.display = "flex";
        roomBox.style.flexWrap = "wrap";
        roomBox.style.alignContent = "flex-start";
        roomBox.style.gap = "6px";
        roomBox.style.padding = "6px";
        roomBox.style.border = "1px solid #d1d5db";
        roomBox.style.borderRadius = "4px";
        roomBox.style.background = isLockedDisabled ? "#e5e7eb" : "#f3f4f6";

        const roomPlayers = Array.isArray(ChatRoomCharacter)
            ? ChatRoomCharacter.filter(
                (c): c is Character & { MemberNumber: number } =>
                    typeof c?.MemberNumber === "number" && Number.isInteger(c.MemberNumber) && c.MemberNumber >= 0
            )
            : [];

        if (roomPlayers.length === 0) {
            const noRoomEl = document.createElement("div");
            noRoomEl.textContent = "Not currently in a chat room.";
            noRoomEl.style.color = "#6b7280";
            noRoomEl.style.fontSize = "0.82em";
            noRoomEl.style.padding = "4px";
            roomBox.appendChild(noRoomEl);
        } else {
            const selectedSet = new Set<number>(numbers);
            for (const roomChar of roomPlayers) {
                const memNum = roomChar.MemberNumber;
                const isAdded = selectedSet.has(memNum);
                const roleTag = this.mode === "inspect-padlock" && this.target?.MemberNumber === memNum
                    ? " [Wearer]"
                    : (roomChar.IsPlayer() ? " [You]" : "");

                const pillBtn = document.createElement("button");
                pillBtn.type = "button";
                pillBtn.disabled = isLockedDisabled;
                pillBtn.textContent = `${isAdded ? "✓" : "+"} ${getNickname(roomChar)} (${memNum})${roleTag}`;
                pillBtn.style.padding = "5px 10px";
                pillBtn.style.borderRadius = "999px";
                pillBtn.style.border = isAdded ? "1.5px solid #047857" : "1.5px solid #9ca3af";
                pillBtn.style.background = isAdded ? "#d1fae5" : "#ffffff";
                pillBtn.style.color = isAdded ? "#065f46" : "#111827";
                pillBtn.style.fontSize = "0.82em";
                pillBtn.style.fontWeight = isAdded ? "bold" : "normal";
                pillBtn.style.cursor = isLockedDisabled ? "not-allowed" : "pointer";
                pillBtn.style.opacity = isLockedDisabled ? "0.65" : "1";

                if (!isLockedDisabled) {
                    pillBtn.addEventListener("click", (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const nextSet = new Set<number>(this.padlockSettings.memberNumbers ?? []);
                        if (nextSet.has(memNum)) {
                            nextSet.delete(memNum);
                        } else {
                            nextSet.add(memNum);
                        }
                        this.padlockSettings.memberNumbers = [...nextSet];
                        this.renderMemberNumbersEditor(container);
                    });
                }

                roomBox.appendChild(pillBtn);
            }
        }

        container.appendChild(roomBox);
    }

    constructor(args: InspectPadlock)
    constructor(args: EditSyncConfig)
    constructor(args: InspectPadlock | EditSyncConfig) {
        super();
        this.mode = args.mode;

        switch (args.mode) {
            case "inspect-padlock": {
                this.itemGroupName = args.itemGroup.Name;
                this.target = args.target;
                this.padlockSettings = cloneDeep(getPadlockSettings(args.target, args.itemGroup.Name)!);
                this.combinationToLock = {
                    value: "",
                    type: "password",
                    wasChanged: false
                };
                break;
            }
            case "edit-sync-config": {
                this.padlockSettings = cloneDeep({
                    ...args.syncConfig,
                    combination: {
                        ...args.syncConfig.combination!,
                        hash: ""
                    },
                    item: null,
                    name: undefined,
                    owner: Player.MemberNumber
                });
                this.combinationToLock = {
                    value: args.syncConfig.combination?.value ?? "",
                    type: args.syncConfig.combination?.type ?? "password",
                    wasChanged: false
                };
                this.currentSyncConfigName = args.syncConfig.name;
                break;
            }
            default: {
                logger.error("Unknown subscreen mode");
            }
        }

        this.padlockSettings.minimumRole ??= KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
        this.padlockSettings.memberNumbers ??= [];
        this.padlockSettings.preventCheatCommands ??= false;
        this.padlockSettings.preventCheatButtons ??= false;
        this.padlockSettings.baseLock ??= BasePadlock.EXCLUSIVE;
        this.padlockSettings.note ??= "";
        this.padlockSettings.combinationHint ??= "";
        this.padlockSettings.multiStepUnlock ??= false;
        this.padlockSettings.removeItemOnTimerExpire ??= false;

        this.combinationToUnlock = {
            value: "",
            isCorrect: null
        };
    }

    public onLoad(): void {
        this.syncTabCanvasCharacter = CharacterCreate(Player.AssetFamily, CharacterType.NPC, "LC_CanvasCharacter");
        ServerAppearanceLoadFromBundle(
            this.syncTabCanvasCharacter,
            this.syncTabCanvasCharacter.AssetFamily,
            ServerAppearanceBundle(this.mode === "inspect-padlock" ? this.target.Appearance : Player.Appearance)
        );
        CharacterRefresh(this.syncTabCanvasCharacter);

        this.saveButtonElement = this.createButton({
            anchor: "bottom-right",
            x: 80,
            y: 50,
            width: 400,
            padding: 4,
            variant: "filled",
            text: getText("common.save"),
            isDisabled: () => !this.canEdit(),
            onClick: async () => {
                if (this.mode === "inspect-padlock") {
                    const updateConfig = this.buildCleanUpdateData();
                    if (this.target.IsPlayer()) {
                        const result = await validatePadlockSettingsUpdate(Player, updateConfig, this.itemGroupName);
                        if (result.valid) {
                            await changePadlockSettings(this.itemGroupName, result.data);
                            const currentItem = InventoryGet(Player, this.itemGroupName);
                            if (currentItem) {
                                const itemName = smartGetItemName(currentItem);
                                messagesManager.sendAction(
                                    `${getNickname(Player)} changed devious padlock's configurations on <possessive> ${itemName}`
                                );
                            }
                        }
                    } else {
                        messagesManager.sendPacket<UpdatePadlockMessageDto>("changePadlockSettings", {
                            groupName: this.itemGroupName,
                            config: updateConfig,
                            targetMemberNumber: this.target.MemberNumber
                        }, this.target.MemberNumber);
                    }
                } else {
                    this.commitPendingMemberNumbers();
                    const { item, owner, combination, lockTag, lockedAt, ...rest } = this.padlockSettings;
                    const profile: DeviousPadlockProfile = {
                        ...rest,
                        name: this.currentSyncConfigName,
                        combination: {
                            type: this.combinationToLock.type,
                            value: this.combinationToLock.value
                        }
                    };
                    modStorage.deviousPadlock.profiles ??= [];
                    const configIndex = modStorage.deviousPadlock.profiles.findIndex((c) => c.name === this.currentSyncConfigName);
                    if (configIndex === -1) {
                        modStorage.deviousPadlock.profiles.push(profile);
                    } else {
                        modStorage.deviousPadlock.profiles[configIndex] = profile;
                    }
                    syncStorage();
                    toastsManager.success({
                        message: getText("toasts.profile_saved"),
                        duration: 3000
                    });
                }
                this.exit();
            }
        });

        this.createTabs({
            x: 65,
            y: 60,
            width: 1725,
            tabs: [
                {
                    name: getText("settings.devious_padlock_editor.tabs.general"),
                    load: () => {
                        this.generalKeyDownListener = this.generalKeyDown.bind(this);
                        window.addEventListener("keydown", this.generalKeyDownListener);
                        this.createText({
                            text: getText("settings.devious_padlock_editor.protected_from_cheats"),
                            x: 100,
                            y: 200,
                            width: 500,
                            withBackground: true,
                            color: "red",
                            padding: 2
                        }).style.textAlign = "center";

                        this.createText({
                            text: getText("settings.devious_padlock_editor.member_number_on_padlock") + " " + this.padlockSettings.owner,
                            width: 900,
                            x: 100,
                            y: 340
                        });

                        if (this.mode === "inspect-padlock") {
                            const lockedOnDate = this.padlockSettings.lockedAt
                                ? new Date(this.padlockSettings.lockedAt)
                                : null;
                            const lockedOnText = lockedOnDate && !Number.isNaN(lockedOnDate.getTime())
                                ? lockedOnDate.toUTCString()
                                : "Unknown";

                            this.createText({
                                text: `Locked on: ${lockedOnText}`,
                                width: 900,
                                x: 100,
                                y: 405
                            });
                        }

                        this.createText({
                            x: 100,
                            y: 480,
                            text: getText("settings.devious_padlock_editor.padlock_can_be_unlocked")
                        }).style.fontWeight = "bold";

                        this.createText({
                            x: 140,
                            y: 540,
                            width: 800,
                            text: getText("settings.devious_padlock_editor.unlock_by_key_note")
                        });

                        this.createText({
                            x: 140,
                            y: 730,
                            width: 800,
                            text: getText("settings.devious_padlock_editor.unlock_by_timer_note")
                        });

                        const multiStepActive = isMultiStepUnlockActive(this.padlockSettings);
                        this.createText({
                            x: 140,
                            y: 830,
                            width: 800,
                            text: multiStepActive
                                ? "<b>3.</b> Multi-Step Unlock (2FA) is active: unlocking requires BOTH key permission and the correct code (lock creator is exempt)."
                                : getText("settings.devious_padlock_editor.unlock_by_code_note")
                        });

                        if (this.mode === "inspect-padlock") {
                            this.createButton({
                                icon: "Icons/Copy.png",
                                anchor: "bottom-right",
                                x: 80,
                                y: 210,
                                width: 90,
                                height: 90,
                                tooltip: {
                                    text: getText("tooltips.export_profile"),
                                    position: "left"
                                },
                                onClick: async () => {
                                    const result = await dialogsManager.prompt({
                                        message: getText("dialogs.name_of_profile")
                                    });
                                    if (result === false || result.trim() === "") return;
                                    modStorage.deviousPadlock.profiles ??= [];
                                    const configIndex = modStorage.deviousPadlock.profiles.findIndex((c) => c.name === result);
                                    if (configIndex !== -1 && (await dialogsManager.confirm({ message: getText("dialogs.confirm_profile_overwriting") })) === false) return;
                                    const { owner, item, combination, lockTag, lockedAt, ...rest } = cloneDeep(this.padlockSettings);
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

                        if (this.mode === "inspect-padlock" && typeof this.padlockSettings.combination?.hash === "string") {
                            const enterCombinationLabel = this.createText({
                                text: multiStepActive
                                    ? `${getText("settings.devious_padlock_editor.enter_combination")} (2FA: Key + Code)`
                                    : getText("settings.devious_padlock_editor.enter_combination"),
                                x: 1050,
                                y: 195,
                                width: 750
                            });

                            if (this.padlockSettings.combination.type === "password") {
                                const combination = this.createInput({
                                    x: 1050,
                                    y: 255,
                                    width: 560,
                                    padding: 2,
                                    placeholder: getText("settings.devious_padlock_editor.password_placeholder"),
                                    value: this.combinationToUnlock.value,
                                    onInput: () => this.checkCombination(combination as HTMLInputElement)
                                });
                            } else {
                                this.pincodeCombinationInputs = [];
                                for (let i = 0; i < 6; i++) {
                                    const input = this.createInput({
                                        x: 1050 + i * 85,
                                        y: 255,
                                        padding: 1,
                                        width: 65,
                                        height: 75,
                                        value: this.combinationToUnlock.value[i] ?? "",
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

                            this.createButton({
                                text: getText("settings.devious_padlock_editor.remove_padlock"),
                                x: 1050,
                                y: 350,
                                padding: 2,
                                isDisabled: () => !this.canRemoveWithCombination(),
                                onClick: async () => {
                                    if (!this.canRemoveWithCombination()) return;
                                    const confirmation = await dialogsManager.confirm({
                                        message: getText("dialogs.confirm_padlock_removing"),
                                    });
                                    if (!confirmation) return;
                                    if (this.target.IsPlayer()) {
                                        if (this.canRemoveWithCombination()) {
                                            const currentItem = InventoryGet(Player, this.itemGroupName);
                                            const itemName = currentItem ? smartGetItemName(currentItem) : this.itemGroupName;
                                            delete modStorage.deviousPadlock.itemGroups![this.itemGroupName];
                                            unsyncItemGroups([this.itemGroupName], false);
                                            runDogsInternalAction(() => InventoryUnlock(Player, this.itemGroupName));
                                            ChatRoomCharacterUpdate(Player);
                                            syncStorage();
                                            messagesManager.sendAction(
                                                `${getNickname(Player)} entered the correct combination and devious padlock was unlocked on <possessive> ${itemName}`
                                            );
                                            this.exit();
                                        }
                                    } else {
                                        messagesManager.sendPacket<RemovePadlockMessageDto>("removePadlock", {
                                            groupName: this.itemGroupName,
                                            combination: this.combinationToUnlock.value,
                                            targetMemberNumber: this.target.MemberNumber
                                        }, this.target.MemberNumber);
                                        this.exit();
                                    }
                                }
                            });

                            if (multiStepActive && !canUnlockPadlock(this.itemGroupName, Player, this.target)) {
                                this.createText({
                                    text: "Requires unlock permission + code",
                                    x: 1380,
                                    y: 362,
                                    width: 420,
                                    color: "#b45309",
                                    fontSize: 2.8
                                });
                            }

                            const hintText = (this.padlockSettings.combinationHint ?? "").trim();
                            if (hintText !== "") {
                                const wearerIsBlind = this.target.IsPlayer() && isPlayerCurrentlyBlind();
                                const hintContainer = this.createContainer({
                                    x: 1050,
                                    y: 448,
                                    width: 750,
                                    height: 225
                                });
                                hintContainer.style.display = "flex";
                                hintContainer.style.flexDirection = "column";
                                hintContainer.style.boxSizing = "border-box";
                                hintContainer.style.background = wearerIsBlind ? "#f3f4f6" : "#ffffff";
                                hintContainer.style.border = "2px solid #1f2937";
                                hintContainer.style.borderRadius = "6px";
                                hintContainer.style.padding = "10px 14px";
                                hintContainer.style.gap = "6px";
                                hintContainer.style.overflow = "hidden";
                                hintContainer.style.fontFamily = CommonGetFontName();

                                const hintHeader = document.createElement("div");
                                hintHeader.style.display = "flex";
                                hintHeader.style.alignItems = "center";
                                hintHeader.style.justifyContent = "space-between";
                                hintHeader.style.fontWeight = "bold";
                                hintHeader.style.fontSize = "0.82em";
                                hintHeader.style.lineHeight = "1.2";
                                hintHeader.style.color = "#111827";
                                hintHeader.textContent = "Hint";

                                if (wearerIsBlind) {
                                    const blindBadge = document.createElement("span");
                                    blindBadge.textContent = "Hidden while blind";
                                    blindBadge.style.fontSize = "0.85em";
                                    blindBadge.style.color = "#b45309";
                                    blindBadge.style.fontWeight = "bold";
                                    hintHeader.appendChild(blindBadge);
                                }

                                const hintBody = document.createElement("div");
                                hintBody.style.flex = "1";
                                hintBody.style.minHeight = "0";
                                hintBody.style.overflowY = "auto";
                                hintBody.style.whiteSpace = "pre-wrap";
                                hintBody.style.wordBreak = "break-word";
                                hintBody.style.fontSize = "1em";
                                hintBody.style.lineHeight = "1.35";
                                hintBody.style.padding = "8px 10px";
                                hintBody.style.border = "1px solid #d1d5db";
                                hintBody.style.borderRadius = "4px";
                                hintBody.style.background = wearerIsBlind ? "#e5e7eb" : "#f9fafb";
                                if (wearerIsBlind) {
                                    hintBody.style.color = "#6b7280";
                                    hintBody.style.fontStyle = "italic";
                                    hintBody.textContent = "You are blind and cannot read the hint right now.";
                                } else {
                                    hintBody.style.color = "#111827";
                                    hintBody.textContent = hintText;
                                }

                                hintContainer.appendChild(hintHeader);
                                hintContainer.appendChild(hintBody);

                                // Match the General tab's normal text size dynamically (including on window resize)
                                const syncHintFontSize = () => {
                                    const matchedSize =
                                        enterCombinationLabel.style.fontSize ||
                                        window.getComputedStyle(enterCombinationLabel).fontSize ||
                                        "min(3.4vh, 1.7vw)";
                                    hintContainer.style.fontSize = matchedSize;
                                };
                                syncHintFontSize();
                                window.requestAnimationFrame(syncHintFontSize);
                                this.clearActiveTabResizeListener();
                                this.activeTabResizeListener = () => window.requestAnimationFrame(syncHintFontSize);
                                window.addEventListener("resize", this.activeTabResizeListener);
                            }
                        }

                        if (this.padlockSettings.unlockTime) {
                            const autoRemoveNote = this.padlockSettings.removeItemOnTimerExpire
                                ? " (auto-removes item)"
                                : "";
                            this.createText({
                                text: `${getText("settings.devious_padlock_editor.timer_expires_at")} ${new Date(this.padlockSettings.unlockTime).toUTCString()}${autoRemoveNote}`,
                                x: 1050,
                                y: 695,
                                width: 750
                            });
                        }
                    },
                    unload: () => {
                        if (this.generalKeyDownListener) window.removeEventListener("keydown", this.generalKeyDownListener);
                        this.clearActiveTabResizeListener();
                    }
                },
                {
                    name: getText("settings.devious_padlock_editor.tabs.locking"),
                    load: () => {
                        this.createText({
                            text: getText("settings.devious_padlock_editor.combination"),
                            width: 850,
                            x: 100,
                            y: 195,
                            withBackground: true,
                            padding: 2
                        });

                        const combinationTypeBtn = this.createButton({
                            text: `${getText("settings.devious_padlock_editor.type_label")} ${this.combinationToLock.type === "password" ? getText("settings.devious_padlock_editor.password_placeholder") : getText("settings.devious_padlock_editor.pin_placeholder")}`,
                            width: 580,
                            x: 100,
                            y: 265,
                            padding: 2,
                            isDisabled: () => !this.canEdit(),
                            onClick: () => {
                                this.combinationToLock.type = this.combinationToLock.type === "password" ? "PIN-Code" : "password";
                                combinationTypeBtn.textContent = `${getText("settings.devious_padlock_editor.type_label")} ${this.combinationToLock.type === "password" ? getText("settings.devious_padlock_editor.password_placeholder") : getText("settings.devious_padlock_editor.pin_placeholder")}`;
                                combination.setAttribute("maxlength", this.combinationToLock.type === "password" ? "25" : "6");
                                combination.setAttribute("minlength", this.combinationToLock.type === "password" ? "1" : "6");
                            }
                        });

                        const combination = this.createInput({
                            placeholder: getText("settings.devious_padlock_editor.combination_placeholder"),
                            x: 100,
                            y: 345,
                            width: 850,
                            padding: 2,
                            value: this.combinationToLock.value,
                            isDisabled: () => !this.canEdit(),
                            onInput: () => {
                                if (
                                    this.combinationToLock.type === "PIN-Code" &&
                                    combination.value.length > 0 &&
                                    !/^\d+$/.test(combination.value)
                                ) {
                                    combination.value = combination.value.replace(/\D/g, "");
                                }
                                this.combinationToLock.value = combination.value;
                                this.combinationToLock.wasChanged = true;
                            }
                        });
                        combination.setAttribute("maxlength", this.combinationToLock.type === "password" ? "25" : "6");
                        combination.setAttribute("minlength", this.combinationToLock.type === "password" ? "1" : "6");

                        const multiStepCheckboxEl = this.createCheckbox({
                            text: "Multi-step unlock (key + code; creator exempt)",
                            x: 100,
                            y: 432,
                            width: 850,
                            isChecked: Boolean(this.padlockSettings.multiStepUnlock),
                            isDisabled: () => !this.canEdit(),
                            onChange: () => {
                                this.padlockSettings.multiStepUnlock = !this.padlockSettings.multiStepUnlock;
                            }
                        });

                        const hintLabel = this.createText({
                            text: `Hint for Password / PIN (optional, max ${MAX_COMBINATION_HINT_LENGTH} chars):`,
                            x: 100,
                            y: 500,
                            width: 850,
                            fontSize: 2.8
                        });

                        const hintInput = this.createInput({
                            x: 100,
                            y: 544,
                            width: 850,
                            height: 162,
                            textArea: true,
                            value: this.padlockSettings.combinationHint ?? "",
                            placeholder: "Optional hint or riddle for Password / PIN (hidden from wearer while blind)...",
                            isDisabled: () => !this.canEdit(),
                            onInput: () => {
                                if (hintInput.value.length > MAX_COMBINATION_HINT_LENGTH) {
                                    hintInput.value = hintInput.value.slice(0, MAX_COMBINATION_HINT_LENGTH);
                                }
                                this.padlockSettings.combinationHint = hintInput.value;
                            },
                            onChange: () => {
                                this.padlockSettings.combinationHint = hintInput.value.slice(0, MAX_COMBINATION_HINT_LENGTH);
                            }
                        });
                        hintInput.setAttribute("maxlength", String(MAX_COMBINATION_HINT_LENGTH));
                        hintInput.style.resize = "none";
                        hintInput.style.overflowY = "auto";
                        const stopHintKeys = (e: KeyboardEvent) => e.stopPropagation();
                        hintInput.addEventListener("keydown", stopHintKeys);
                        hintInput.addEventListener("keypress", stopHintKeys);
                        hintInput.addEventListener("keyup", stopHintKeys);

                        this.createButton({
                            text: getText("common.reset"),
                            x: 700,
                            y: 265,
                            width: 250,
                            padding: 2,
                            isDisabled: () => !this.canEdit(),
                            onClick: () => {
                                toastsManager.success({
                                    message: getText("toasts.combination_reset"),
                                    duration: 3500
                                });
                                this.combinationToLock.value = "";
                                this.combinationToLock.wasChanged = true;
                                combination.value = "";
                                this.padlockSettings.combinationHint = "";
                                hintInput.value = "";
                                this.padlockSettings.multiStepUnlock = false;
                                const checkboxInput = multiStepCheckboxEl?.querySelector<HTMLInputElement>("input[type='checkbox']");
                                if (checkboxInput) checkboxInput.checked = false;
                            }
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.unlock_time"),
                            x: 1050,
                            y: 195,
                            width: 850,
                            withBackground: true,
                            padding: 2
                        });

                        const removeItemOnTimerCheckboxEl = this.createCheckbox({
                            text: "Remove item when timer expires",
                            x: 1350,
                            y: 199,
                            width: 540,
                            isChecked: Boolean(this.padlockSettings.removeItemOnTimerExpire),
                            isDisabled: () => !this.canEdit(),
                            onChange: () => {
                                this.padlockSettings.removeItemOnTimerExpire = !this.padlockSettings.removeItemOnTimerExpire;
                            }
                        });
                        if (removeItemOnTimerCheckboxEl) {
                            removeItemOnTimerCheckboxEl.style.zIndex = "2";
                        }

                        // Scale both checkboxes and hint textarea to match the compact Hint label so nothing wraps/overlaps
                        const applyCompactCheckboxStyle = (checkboxEl: HTMLElement | null, fontSize: string) => {
                            if (!checkboxEl) return;
                            checkboxEl.style.fontSize = fontSize;
                            checkboxEl.style.alignItems = "center";
                            checkboxEl.querySelectorAll<HTMLElement>("span, p, label, div").forEach((el) => {
                                el.style.fontSize = fontSize;
                                el.style.lineHeight = "1.2";
                            });
                        };
                        const syncLockingTabFontSizes = () => {
                            const compactSize =
                                hintLabel.style.fontSize ||
                                window.getComputedStyle(hintLabel).fontSize ||
                                "min(2.4vh, 1.2vw)";
                            applyCompactCheckboxStyle(multiStepCheckboxEl, compactSize);
                            applyCompactCheckboxStyle(removeItemOnTimerCheckboxEl, compactSize);
                            hintInput.style.fontSize = compactSize;
                            hintInput.style.lineHeight = "1.35";
                        };
                        syncLockingTabFontSizes();
                        window.requestAnimationFrame(syncLockingTabFontSizes);
                        this.clearActiveTabResizeListener();
                        this.activeTabResizeListener = () => window.requestAnimationFrame(syncLockingTabFontSizes);
                        window.addEventListener("resize", this.activeTabResizeListener);

                        let unlockTimeValue = "";
                        if (this.padlockSettings.unlockTime) {
                            const utcUnlockTime = new Date(this.padlockSettings.unlockTime);
                            const localUnlockTime = new Date(utcUnlockTime.getTime() - (utcUnlockTime.getTimezoneOffset() * 60000));
                            unlockTimeValue = localUnlockTime.toISOString().slice(0, 16);
                        }
                        const unlockTime = this.createInput({
                            x: 1050,
                            y: 265,
                            width: 580,
                            padding: 2,
                            placeholder: getText("settings.devious_padlock_editor.time_placeholder"),
                            value: unlockTimeValue,
                            onChange: () => {
                                this.padlockSettings.unlockTime = unlockTime.value
                                    ? new Date(unlockTime.value).toISOString()
                                    : "";
                            },
                            isDisabled: () => !this.canEdit()
                        });
                        unlockTime.setAttribute("type", "datetime-local");

                        this.createButton({
                            text: getText("common.reset"),
                            x: 1650,
                            y: 265,
                            width: 250,
                            padding: 2,
                            isDisabled: () => !this.canEdit(),
                            onClick: () => {
                                toastsManager.success({
                                    message: getText("toasts.timer_reset"),
                                    duration: 3500
                                });
                                this.padlockSettings.unlockTime = "";
                                unlockTime.value = "";
                                this.padlockSettings.removeItemOnTimerExpire = false;
                                const timerRemoveCheckboxInput = removeItemOnTimerCheckboxEl?.querySelector<HTMLInputElement>("input[type='checkbox']");
                                if (timerRemoveCheckboxInput) timerRemoveCheckboxInput.checked = false;
                            }
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.unlock_time"),
                            x: 1050,
                            y: 195,
                            width: 850,
                            withBackground: true,
                            padding: 2
                        });

                        let unlockTimeValue = "";
                        if (this.padlockSettings.unlockTime) {
                            const utcUnlockTime = new Date(this.padlockSettings.unlockTime);
                            const localUnlockTime = new Date(utcUnlockTime.getTime() - (utcUnlockTime.getTimezoneOffset() * 60000));
                            unlockTimeValue = localUnlockTime.toISOString().slice(0, 16);
                        }
                        const unlockTime = this.createInput({
                            x: 1050,
                            y: 265,
                            width: 580,
                            padding: 2,
                            placeholder: getText("settings.devious_padlock_editor.time_placeholder"),
                            value: unlockTimeValue,
                            onChange: () => {
                                this.padlockSettings.unlockTime = unlockTime.value
                                    ? new Date(unlockTime.value).toISOString()
                                    : "";
                            },
                            isDisabled: () => !this.canEdit()
                        });
                        unlockTime.setAttribute("type", "datetime-local");

                        this.createButton({
                            text: getText("common.reset"),
                            x: 1650,
                            y: 265,
                            width: 250,
                            padding: 2,
                            isDisabled: () => !this.canEdit(),
                            onClick: () => {
                                toastsManager.success({
                                    message: getText("toasts.timer_reset"),
                                    duration: 3500
                                });
                                this.padlockSettings.unlockTime = "";
                                unlockTime.value = "";
                            }
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.base_lock"),
                            x: 100,
                            y: 730,
                            width: 850,
                            withBackground: true,
                            padding: 2
                        });

                        this.createBackNextButton({
                            x: 100,
                            y: 805,
                            width: 850,
                            height: 80,
                            currentIndex: Object.values(BasePadlock)
                                .indexOf(this.padlockSettings.baseLock!),
                            items: Object.values(BasePadlock)
                                .map((r) => [basePadlockNames[r](), r]),
                            onChange: (value) => {
                                this.padlockSettings.baseLock = value;
                                this.padlockSettings.minimumRole = basePadlockMinimumRole(value, this.padlockSettings.minimumRole);
                            },
                            isDisabled: (value) => {
                                if (this.mode === "edit-sync-config") return false;
                                return (
                                    !this.canEdit() ||
                                    !canUseBasePadlock(Player, this.target, this.padlockSettings.owner, value)
                                );
                            }
                        });

                        this.createText({
                            text: "In addition to the key, the padlock can be unlocked by timer or code. With Multi-Step Unlock enabled, keyholders (except the lock creator) must also enter the code to unlock, and unauthorized users cannot unlock with the code alone.",
                            x: 1050,
                            y: 365,
                            width: 850,
                            height: 175,
                            fontSize: 3,
                            withBackground: true,
                            padding: 2
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.base_lock_description"),
                            x: 1050,
                            y: 565,
                            width: 850,
                            height: 225,
                            fontSize: 3,
                            withBackground: true,
                            padding: 2
                        });
                    },
                    unload: () => {
                        this.clearActiveTabResizeListener();
                    }
                },
                {
                    name: getText("settings.devious_padlock_editor.tabs.key_holders"),
                    load: () => {
                        this.createText({
                            text: getText("settings.devious_padlock_editor.minimum_role"),
                            x: 100,
                            y: 200,
                            width: 800,
                        }).style.textAlign = "center";

                        this.createBackNextButton({
                            x: 100,
                            y: 260,
                            width: 800,
                            height: 80,
                            currentIndex: Object.values(KeyHolderMinimumRole)
                                .slice(Object.values(KeyHolderMinimumRole).length / 2)
                                .indexOf(this.padlockSettings.minimumRole!),
                            items: Object.values(KeyHolderMinimumRole)
                                .slice(Object.values(KeyHolderMinimumRole).length / 2)
                                .map((r) => [minimumRolesNames[r as KeyHolderMinimumRole](), r]),
                            onChange: (value) => this.padlockSettings.minimumRole = value,
                            isDisabled: (value) => {
                                if (this.mode === "edit-sync-config") return false;
                                return (
                                    !this.canEdit()
                                    || !canSetKeyHolderMinimumRole(Player, this.target, value)
                                    || !!this.padlockSettings.baseLock && basePadlockMinimumRole(this.padlockSettings.baseLock, value) !== value
                                );
                            }
                        });

                        // Member Numbers editor with quick room-member selection (works on all Base Locks for the lock owner)
                        const memberNumbersContainer = this.createContainer({
                            x: 100,
                            y: 380,
                            width: 800,
                            height: 555
                        });
                        this.renderMemberNumbersEditor(memberNumbersContainer);

                        this.createText({
                            x: 1200,
                            y: 210,
                            width: 700,
                            height: 200,
                            text: getText("settings.devious_padlock_editor.minimum_role_description"),
                            withBackground: true,
                            padding: 2
                        });

                        this.createText({
                            x: 1000,
                            y: 450,
                            width: 900,
                            height: 225,
                            text: "Add specific member numbers (or tap players currently in the room) who receive access to configure this item — supported on all Base Locks for DOGS users. On Exclusive Padlocks they can also unlock the padlock; on Owner & Lovers Padlocks they can configure locked items (like Chastity Belts) without being able to remove the padlock. Only the lock owner can edit this list.",
                            withBackground: true,
                            padding: 2
                        });
                    },
                    unload: () => {
                        this.commitPendingMemberNumbers();
                        this.memberNumberInputElement = null;
                    },
                    run: () => {
                        this.drawPolylineArrow({
                            points: [
                                { x: 1180, y: 350 },
                                { x: 1100, y: 350 },
                                { x: 1100, y: 280 },
                                { x: 925, y: 280 }
                            ]
                        });

                        this.drawPolylineArrow({
                            points: [
                                { x: 1450, y: 690 },
                                { x: 1450, y: 800 },
                                { x: 925, y: 800 }
                            ]
                        });
                    }
                },
                {
                    name: getText("settings.devious_padlock_editor.tabs.note"),
                    load: () => {
                        const note = this.createInput({
                            x: 200,
                            y: 200,
                            width: 1600,
                            height: 600,
                            textArea: true,
                            value: this.padlockSettings.note,
                            placeholder: getText("settings.devious_padlock_editor.note_placeholder"),
                            isDisabled: () => !this.canEdit(),
                            onChange: () => {
                                this.padlockSettings.note = note.value;
                            }
                        });
                    }
                },
                {
                    name: getText("settings.devious_padlock_editor.tabs.advanced"),
                    load: () => {
                        this.createCheckbox({
                            text: getText("settings.devious_padlock_editor.prevent_cheat_commands"),
                            x: 100,
                            y: 200,
                            width: 800,
                            isChecked: this.padlockSettings.preventCheatCommands!,
                            isDisabled: () => !this.canEdit(),
                            onChange: () => {
                                this.padlockSettings.preventCheatCommands = !this.padlockSettings.preventCheatCommands;
                            }
                        });

                        this.createCheckbox({
                            text: "Prevent cheat mod buttons & bypasses",
                            x: 100,
                            y: 300,
                            width: 950,
                            isChecked: this.padlockSettings.preventCheatButtons!,
                            isDisabled: () => !this.canEdit(),
                            onChange: () => {
                                this.padlockSettings.preventCheatButtons = !this.padlockSettings.preventCheatButtons;
                            }
                        });

                        this.createText({
                            text: "Extra protection on top of automatic lock reapplying (reapply always stays enabled). Blocks unauthorized release, unlock, item-removal, item-replacement, outfit-override, and force-leave bypasses from external mods — both on yourself and on other players — while keeping authorized keyholders working normally.",
                            x: 100,
                            y: 400,
                            width: 950,
                            withBackground: true,
                            padding: 2
                        });
                    }
                },
                this.mode === "inspect-padlock" && {
                    name: getText("settings.devious_padlock_editor.tabs.syncing"),
                    run: async () => {
                        DrawCharacter(this.syncTabCanvasCharacter, 1550, 125, 0.85, true);
                        for (const group of AssetGroup) {
                            if (!Array.isArray(group.Zone)) continue;
                            const groupItem = InventoryGet(this.target, group.Name);
                            if (!groupItem) continue;
                            if (!group.IsItem()) continue;
                            if (!isDeviousLock(groupItem, this.target)) continue;
                            let borderColor: string;
                            let fillColor: string;
                            const canSyncZone =
                                canDirectUnlockPadlock(group.Name, Player, this.target) ||
                                (group.Name === this.itemGroupName && this.canEdit());
                            if (
                                canSyncZone &&
                                (
                                    this.syncingSelectedProfile.padlockSettings.baseLock === undefined ||
                                    canUseBasePadlock(Player, this.target, this.padlockSettings.owner, this.syncingSelectedProfile.padlockSettings.baseLock)
                                ) &&
                                (
                                    this.syncingSelectedProfile.padlockSettings.minimumRole === undefined ||
                                    canSetKeyHolderMinimumRole(Player, this.target, this.syncingSelectedProfile.padlockSettings.minimumRole)
                                )
                            ) {
                                if (this.zoneNamesToSync.includes(group.Name)) {
                                    borderColor = ZoneBorderColor.TO_SYNC;
                                    fillColor = ZoneFillColor.TO_SYNC;
                                } else {
                                    borderColor = ZoneBorderColor.CAN_BE_SYNCED;
                                    fillColor = ZoneFillColor.CAN_BE_SYNCED;
                                }
                            } else {
                                borderColor = ZoneBorderColor.LIMITED;
                                fillColor = ZoneFillColor.LIMITED;
                            }
                            if (isItemGroupSyncedWithConfig(this.target, group.Name, this.syncingSelectedProfile.padlockSettings)) {
                                borderColor = ZoneBorderColor.SYNCED;
                                fillColor = ZoneFillColor.SYNCED;
                            }
                            DrawAssetGroupZone(this.syncTabCanvasCharacter, group.Zone, 0.85, 1550, 125, this.syncTabCanvasCharacter.HeightRatio, borderColor, group.Name === this.itemGroupName ? 3 + Math.sin(Date.now() / 200) * 0.85 : 2.5, fillColor);
                        }
                    },
                    load: () => {
                        this.syncingClickListener = this.syncingClick.bind(this);
                        window.addEventListener("click", this.syncingClickListener);
                        this.saveButtonElement.style.display = "none";
                        this.syncingSelectedProfileName = getText("settings.devious_padlock_editor.current_config");
                        const { item, owner, lockTag, lockedAt, ...rest } = this.padlockSettings;
                        this.syncingSelectedProfile ??= {
                            padlockSettings: cloneDeep(rest)
                        };
                        this.syncingSelectedProfile.padlockSettings = cloneDeep(rest);
                        this.syncingSelectedProfile.settings = undefined;

                        this.createContainer({
                            x: 1250,
                            y: 220,
                            width: 30,
                            height: 30,
                            modules: {
                                base: [
                                    new StyleModule({
                                        background: ZoneBorderColor.CAN_BE_SYNCED,
                                        border: "1px solid black",
                                    })
                                ]
                            }
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.zones_you_can_sync"),
                            x: 1300,
                            y: 220,
                            fontSize: 2.5,
                            width: 280,
                            height: 60
                        });

                        this.createContainer({
                            x: 1250,
                            y: 300,
                            width: 30,
                            height: 30,
                            modules: {
                                base: [
                                    new StyleModule({
                                        background: ZoneBorderColor.LIMITED,
                                        border: "1px solid black",
                                    })
                                ]
                            }
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.zones_you_cant_sync"),
                            x: 1300,
                            y: 300,
                            fontSize: 2.5,
                            width: 280,
                            height: 90
                        });

                        this.createContainer({
                            x: 1250,
                            y: 400,
                            width: 30,
                            height: 30,
                            modules: {
                                base: [
                                    new StyleModule({
                                        background: ZoneBorderColor.TO_SYNC,
                                        border: "1px solid black",
                                    })
                                ]
                            }
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.zones_to_sync"),
                            x: 1300,
                            y: 400,
                            fontSize: 2.5,
                            width: 280,
                            height: 60
                        });

                        this.createContainer({
                            x: 1250,
                            y: 480,
                            width: 30,
                            height: 30,
                            modules: {
                                base: [
                                    new StyleModule({
                                        background: ZoneBorderColor.SYNCED,
                                        border: "1px solid black",
                                    })
                                ]
                            }
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.zones_already_synced"),
                            x: 1300,
                            y: 480,
                            fontSize: 2.5,
                            width: 280,
                            height: 60
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.profile_heading"),
                            x: 200,
                            y: 220,
                            width: 600,
                            withBackground: true,
                            padding: 2
                        });

                        this.createSelect({
                            x: 200,
                            y: 325,
                            width: 600,
                            options: [
                                {
                                    name: getText("settings.devious_padlock_editor.current_config"),
                                    text: getText("settings.devious_padlock_editor.current_config_description")
                                },
                                ...(
                                    modStorage.deviousPadlock.profiles?.map((c) => ({
                                        name: c.name,
                                        text: c.name
                                    }))
                                ) ?? []
                            ],
                            onChange: async (configName) => {
                                if (configName === getText("settings.devious_padlock_editor.current_config") || configName === "Current Config") {
                                    const { item: _item, owner: _owner, lockTag: _lockTag, lockedAt: _lockedAt, ...currentRest } = this.padlockSettings;
                                    this.syncingSelectedProfile.padlockSettings = cloneDeep(currentRest);
                                    this.syncingSelectedProfile.settings = undefined;
                                    this.syncingSelectedProfileName = configName;
                                    return;
                                }
                                const profile = modStorage.deviousPadlock.profiles?.find((c) => c.name === configName);
                                if (!profile) return;
                                const { name, combination, ...profileRest } = profile;
                                const settings: SyncablePadlockConfig = cloneDeep(profileRest);
                                if (combination && combination.value.trim() !== "") {
                                    settings.combination = {
                                        type: combination.type,
                                        hash: await hashCombination(combination.value)
                                    };
                                }
                                this.syncingSelectedProfile.padlockSettings = settings;
                                this.syncingSelectedProfile.settings = profile;
                                this.syncingSelectedProfileName = configName;
                            },
                            currentOption: this.syncingSelectedProfileName
                        });

                        this.createButton({
                            text: getText("settings.devious_padlock_editor.sync_padlocks"),
                            x: 200,
                            y: 815,
                            padding: 2,
                            onClick: async () => {
                                if (this.zoneNamesToSync.length === 0) return;
                                const { combination, ...restSync } = this.syncingSelectedProfile.padlockSettings;
                                const config: DeviousPadlockUpdateData = {
                                    baseLock: restSync.baseLock,
                                    minimumRole: restSync.minimumRole,
                                    memberNumbers: restSync.memberNumbers,
                                    note: restSync.note,
                                    preventCheatCommands: restSync.preventCheatCommands,
                                    preventCheatButtons: restSync.preventCheatButtons,
                                    unlockTime: restSync.unlockTime,
                                    removeItemOnTimerExpire: restSync.removeItemOnTimerExpire,
                                    combinationHint: restSync.combinationHint,
                                    multiStepUnlock: restSync.multiStepUnlock,
                                    combinationToUnlock: this.combinationToUnlock.value || undefined
                                };
                                if (this.syncingSelectedProfile.settings?.combination) {
                                    config.combinationToLock = {
                                        type: this.syncingSelectedProfile.settings.combination.type,
                                        value: this.syncingSelectedProfile.settings.combination.value
                                    };
                                } else if (!this.syncingSelectedProfile.settings && this.combinationToLock.wasChanged) {
                                    config.combinationToLock = {
                                        type: this.combinationToLock.type,
                                        value: this.combinationToLock.value
                                    };
                                }
                                let appliedChanges = true;
                                if (this.target.IsPlayer()) {
                                    const localConfig = cloneDeep(this.syncingSelectedProfile.padlockSettings);
                                    if (!this.syncingSelectedProfile.settings && this.combinationToLock.wasChanged) {
                                        if (this.combinationToLock.value.trim() === "") {
                                            delete localConfig.combination;
                                        } else {
                                            localConfig.combination = {
                                                type: this.combinationToLock.type,
                                                hash: await hashCombination(this.combinationToLock.value)
                                            };
                                        }
                                    }
                                    const changedGroups = syncPadlockConfigurationWithItemGroups(this.zoneNamesToSync as AssetGroupItemName[], localConfig);
                                    appliedChanges = changedGroups.length > 0;
                                    announceSyncedPadlocks(Player, Player, changedGroups);
                                } else {
                                    // Always address sync packets strictly to this.target.MemberNumber
                                    messagesManager.sendPacket<SyncPadlockMessageDto>("syncPadlockConfigurations", {
                                        groupNames: this.zoneNamesToSync as AssetGroupItemName[],
                                        settings: config,
                                        targetMemberNumber: this.target.MemberNumber
                                    }, this.target.MemberNumber);
                                }
                                this.exit();
                                toastsManager.success({
                                    message: appliedChanges
                                        ? getText("toasts.profile_applied")
                                        : "Selected padlocks already match this configuration",
                                    duration: 3000
                                });
                            }
                        });

                        this.createText({
                            text: getText("settings.devious_padlock_editor.sync_description"),
                            x: 200,
                            y: 450,
                            width: 800,
                            withBorder: true,
                            padding: 2
                        });
                    },
                    unload: () => {
                        if (this.syncingClickListener) window.removeEventListener("click", this.syncingClickListener);
                        this.saveButtonElement.style.display = "";
                    }
                }
            ].filter((t): t is NonNullable<typeof t> => !!t),
            currentTabName: getText("settings.devious_padlock_editor.tabs.general")
        });
    }

    public onExit() {
        this.clearActiveTabResizeListener();
        if (this.mode === "inspect-padlock") {
            if (ChatRoomData !== null) CommonSetScreen("Online", "ChatRoom");
            else CommonSetScreen("Room", "MainHall");
        }
    }
}
