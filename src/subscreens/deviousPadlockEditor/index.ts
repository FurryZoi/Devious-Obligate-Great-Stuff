import { BaseSubscreen } from "zois-core/ui";
import { modStorage, DeviousPadlockProfile, syncStorage } from "modules/storage";
import { changePadlockSettings, deviousPadlockModule, DeviousPadlockSettings, DeviousPadlockUpdateData, validatePadlockSettingsUpdate } from "modules/deviousPadlock";
import { toastsManager } from "zois-core/toasts";
import { messagesManager } from "zois-core/messaging";
import { getNickname } from "zois-core";
import { smartGetItemName } from "zois-core/wardrobe";
import { cloneDeep } from "lodash-es";
import { getText } from "zois-core/localization";
import { UpdatePadlockMessageDto } from "src/dtos/updatePadlockMessageDto";
import { GeneralDeviousPadlockEditorTab } from "./tabs/general";
import { LockingDeviousPadlockEditorTab } from "./tabs/locking";
import { KeyHoldersDeviousPadlockEditorTab } from "./tabs/keyHolders";
import { NoteDeviousPadlockEditorTab } from "./tabs/note";
import { AdvancedDeviousPadlockEditorTab } from "./tabs/advanced";
import { SyncingDeviousPadlockEditorTab } from "./tabs/syncing";

interface InspectPadlockModeArgs {
    mode: "inspect-padlock"
    groupName: AssetGroupItemName
    targetCharacter: Character
}

interface EditProfileModeArgs {
    mode: "edit-profile"
    profile: DeviousPadlockProfile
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

const DEVIOUS_PADLOCK_EDITOR_SUBSCREEN_TABS = {
    inspectPadlockMode: [
        GeneralDeviousPadlockEditorTab,
        LockingDeviousPadlockEditorTab,
        KeyHoldersDeviousPadlockEditorTab,
        NoteDeviousPadlockEditorTab,
        AdvancedDeviousPadlockEditorTab,
        SyncingDeviousPadlockEditorTab
    ],
    editProfileMode: [
        GeneralDeviousPadlockEditorTab,
        LockingDeviousPadlockEditorTab,
        KeyHoldersDeviousPadlockEditorTab,
        NoteDeviousPadlockEditorTab,
        AdvancedDeviousPadlockEditorTab,
    ]
}

export interface BaseState {
    mode: "inspect-padlock" | "edit-profile"
}

export interface InspectPadlockModeState extends BaseState {
    mode: "inspect-padlock"
    targetCharacter: Character
    groupName: AssetGroupItemName
    padlockSettings: DeviousPadlockSettings
    combinationToUnlock: {
        isCorrect: boolean | null
        value: string
    }
    combinationToLock: {
        wasChanged: boolean
        type: "pin-code" | "password"
        value: string
    }
}

export interface EditProfileModeState extends BaseState {
    mode: "edit-profile"
    profile: DeviousPadlockProfile
}

export type State = InspectPadlockModeState | EditProfileModeState;

export class DeviousPadlockEditorSubscreen extends BaseSubscreen {
    public get name() {
        return "Devious Padlock Editor";
    }

    public saveButtonElement: HTMLButtonElement | null = null;
    public state: State;

    constructor(args: InspectPadlockModeArgs | EditProfileModeArgs) {
        super();

        switch (args.mode) {
            case "inspect-padlock": {
                const padlockSettings = deviousPadlockModule.getPadlockSettings(args.targetCharacter, args.groupName);
                if (padlockSettings === null) throw new Error("Padlock is not existing");
                this.state = {
                    mode: args.mode,
                    groupName: args.groupName,
                    targetCharacter: args.targetCharacter,
                    combinationToLock: {
                        value: "",
                        type: "password",
                        wasChanged: false
                    },
                    combinationToUnlock: {
                        value: "",
                        isCorrect: null
                    },
                    padlockSettings: cloneDeep(padlockSettings)
                };
                break;
            }
            case "edit-profile": {
                this.state = {
                    mode: args.mode,
                    profile: args.profile
                };
                break;
            }
        }
    }

    public canEdit() {
        if (this.state.mode === "edit-profile") return true;
        return deviousPadlockModule.hasKeyToPadlock(this.state.groupName, Player, this.state.targetCharacter) || this.state.combinationToUnlock.isCorrect;
    }

    public onLoad(): void {
        this.saveButtonElement = this.createButton({
            anchor: "bottom-right",
            x: 80,
            y: 60,
            width: 400,
            padding: 3,
            variant: "filled",
            text: getText("common.save"),
            isDisabled: () => !this.canEdit(),
            onClick: async () => {
                if (this.state.mode === "inspect-padlock") {
                    const updateSettingsPayload: DeviousPadlockUpdateData = {
                        baseLock: this.state.padlockSettings.baseLock,
                        minimumRole: this.state.padlockSettings.minimumRole,
                        memberNumbers: this.state.padlockSettings.memberNumbers,
                        note: this.state.padlockSettings.note,
                        preventCheatCommands: this.state.padlockSettings.preventCheatCommands,
                        unlockTime: this.state.padlockSettings.unlockTime,
                        combinationToUnlock: this.state.combinationToUnlock.value ?? undefined,
                        combinationToLock: this.state.combinationToLock.wasChanged ? {
                            type: this.state.combinationToLock.type,
                            value: this.state.combinationToLock.value,
                        } : undefined
                    };
                    if (this.state.targetCharacter.IsPlayer()) {
                        const result = await validatePadlockSettingsUpdate(Player, updateSettingsPayload, this.state.groupName);
                        if (result.valid) {
                            await changePadlockSettings(this.state.groupName, result.data);
                            const itemName = smartGetItemName(InventoryGet(Player, this.state.groupName)!);
                            messagesManager.sendAction(
                                `${getNickname(Player)} changed devious padlock's configurations on <possessive> ${itemName}`
                            );
                        }
                    } else {
                        messagesManager.sendPacket<UpdatePadlockMessageDto>("changePadlockSettings", {
                            groupName: this.state.groupName,
                            settings: updateSettingsPayload
                        }, this.state.targetCharacter.MemberNumber);
                    }
                } else {
                    modStorage.deviousPadlock ??= {};
                    const profileName = this.state.profile.name;
                    const profileIndex = (modStorage.deviousPadlock.profiles ?? []).findIndex((c) => c.name === profileName);
                    if (profileIndex === -1) {
                        modStorage.deviousPadlock.profiles?.push(cloneDeep(this.state.profile));
                    } else {
                        modStorage.deviousPadlock.profiles![profileIndex] = cloneDeep(this.state.profile);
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
            tabs: (
                this.state.mode === "inspect-padlock" ? DEVIOUS_PADLOCK_EDITOR_SUBSCREEN_TABS.inspectPadlockMode : DEVIOUS_PADLOCK_EDITOR_SUBSCREEN_TABS.editProfileMode
            ).map((Constructor) => {
                const tab = new Constructor(this);
                return {
                    name: tab.name,
                    load: () => tab.load(),
                    unload: () => tab.unload(),
                    run: () => tab.run(),
                }
            }),
            currentTabName: getText("settings.devious_padlock_editor.tabs.general")
        });
    }

    public createSubscreenStackBar(): HTMLElement | undefined {
        return undefined;
    }

    public onExit() {
        if (this.state.mode === "inspect-padlock") {
            if (ChatRoomData !== null) CommonSetScreen("Online", "ChatRoom");
            else CommonSetScreen("Room", "MainHall");
        }
    }
}