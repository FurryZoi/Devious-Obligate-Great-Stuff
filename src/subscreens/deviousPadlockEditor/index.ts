import { BaseSubscreen } from "zois-core/ui";
import { changePadlockSettings, createUnlockTimerPayload, deviousPadlockModule, validatePadlockSettingsUpdate } from "modules/deviousPadlock";
import type { DeviousPadlockUpdatePayload, RootDeviousPadlockSettings } from "modules/deviousPadlock";
import { messagesManager } from "zois-core/messaging";
import { getNickname } from "zois-core";
import { smartGetItemName } from "zois-core/wardrobe";
import { cloneDeep } from "lodash-es";
import { getText } from "zois-core/localization";
import { UpdateDeviousPadlockMessageDto } from "dtos/updateDeviousPadlockMessage";
import { GeneralDeviousPadlockEditorTab } from "./tabs/general";
import { LockingDeviousPadlockEditorTab } from "./tabs/locking";
import { KeyHoldersDeviousPadlockEditorTab } from "./tabs/keyHolders";
import { NoteDeviousPadlockEditorTab } from "./tabs/note";
import { AdvancedDeviousPadlockEditorTab } from "./tabs/advanced";
import { LinkingDeviousPadlockEditorTab } from "./tabs/linking";

interface InspectPadlockModeArgs {
    mode: "inspect-padlock"
    groupName: AssetGroupItemName
    targetCharacter: Character
}

const DEVIOUS_PADLOCK_EDITOR_SUBSCREEN_TABS = [
    GeneralDeviousPadlockEditorTab,
    LockingDeviousPadlockEditorTab,
    KeyHoldersDeviousPadlockEditorTab,
    NoteDeviousPadlockEditorTab,
    AdvancedDeviousPadlockEditorTab,
    LinkingDeviousPadlockEditorTab
];

type DeepReadonly<T> = T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

export interface DeviousPadlockEditorState {
    targetCharacter: Character
    groupName: AssetGroupItemName
    readonly padlockSettings: DeepReadonly<RootDeviousPadlockSettings>
    updatePayload: DeviousPadlockUpdatePayload
    isUnlockCombinationCorrect: boolean | null
}

export class DeviousPadlockEditorSubscreen extends BaseSubscreen {
    public get name() {
        return "Devious Padlock Editor";
    }

    public saveButtonElement: HTMLButtonElement | null = null;
    public state: DeviousPadlockEditorState;

    constructor(args: InspectPadlockModeArgs) {
        super();
        const padlockSettings = deviousPadlockModule.getPadlockSettings(args.targetCharacter, args.groupName);
        if (padlockSettings === null) throw new Error("Padlock is not existing");

        this.state = {
            groupName: args.groupName,
            targetCharacter: args.targetCharacter,
            padlockSettings: cloneDeep(padlockSettings),
            updatePayload: {},
            isUnlockCombinationCorrect: null
        };
    }

    public canEdit() {
        return deviousPadlockModule.hasKeyToPadlock(this.state.groupName, Player, this.state.targetCharacter)
            || this.state.isUnlockCombinationCorrect === true;
    }

    public onLoad(): void {
        this.saveButtonElement = this.createButton({
            anchor: "bottom-right",
            x: 80,
            y: 60,
            width: 400,
            padding: 2,
            variant: "filled",
            text: getText("common.save"),
            isDisabled: () => !this.canEdit(),
            onClick: async () => {
                if (this.state.targetCharacter.IsPlayer()) {
                    const result = await validatePadlockSettingsUpdate(Player, this.state.updatePayload, this.state.groupName);
                    if (result.valid) {
                        await changePadlockSettings(this.state.groupName, result.data);
                        const item = InventoryGet(Player, this.state.groupName);
                        if (item) {
                            const itemName = smartGetItemName(item);
                            messagesManager.sendAction(
                                `${getNickname(Player)} changed devious padlock's settings on <possessive> ${itemName}`
                            );
                        }
                    }
                } else {
                    messagesManager.sendPacket<UpdateDeviousPadlockMessageDto>("changeDeviousPadlockSettings", {
                        groupName: this.state.groupName,
                        settings: this.state.updatePayload
                    }, this.state.targetCharacter.MemberNumber);
                }

                this.exit();
            }
        });

        this.createTabs({
            x: 65,
            y: 60,
            width: 1725,
            tabs: DEVIOUS_PADLOCK_EDITOR_SUBSCREEN_TABS.map((Constructor) => {
                const tab = new Constructor(this);
                return {
                    name: tab.name,
                    load: () => tab.load(),
                    unload: () => tab.unload(),
                    run: () => tab.run(),
                };
            }),
            currentTabName: getText("settings.devious_padlock_editor.tabs.general")
        });
    }

    public createSubscreenStackBar(): HTMLElement | undefined {
        return undefined;
    }

    public onExit() {
        if (ChatRoomData !== null) CommonSetScreen("Online", "ChatRoom");
        else CommonSetScreen("Room", "MainHall");
    }
}
