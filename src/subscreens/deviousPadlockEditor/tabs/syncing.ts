
import { modStorage } from "modules/storage";
import { DeviousPadlockProfile } from "modules/storage";
import { DeviousPadlockSettings, DeviousPadlockUpdateData, deviousPadlockModule, hashCombination, syncPadlockConfigurationWithItemGroups } from "modules/deviousPadlock";
import { toastsManager } from "zois-core/toasts";
import { messagesManager } from "zois-core/messaging";
import { StyleModule } from "zois-core/shard-modules";
import { cloneDeep } from "lodash-es";
import { SyncPadlockMessageDto } from "src/dtos/syncPadlockMessageDto";
import { getText } from "zois-core/localization";
import { BaseDeviousPadlockEditorTab } from "./base";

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

export class SyncingDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    private canvasCharacter!: Character;
    private zoneNamesToSync: AssetGroupItemName[] = [];
    private clickListener: ((e: MouseEvent) => void) | null = null;
    private syncingSelectedProfile!: {
        settings?: DeviousPadlockProfile
        padlockSettings: Omit<DeviousPadlockSettings, "item" | "owner">
    };
    private syncingSelectedProfileName!: string;

    public get name(): string {
        return getText("settings.devious_padlock_editor.tabs.syncing");
    }

    private click(e: MouseEvent): void {
        const state = this.subscreen.state;
        if (state.mode !== "inspect-padlock") return;

        for (const group of AssetGroup) {
            if (!Array.isArray(group.Zone)) continue;
            const groupItem = InventoryGet(state.targetCharacter, group.Name);
            if (!groupItem) continue;
            if (!group.IsItem()) continue;
            if (!deviousPadlockModule.hasPadlock(state.targetCharacter, group.Name)) continue;
            if (!deviousPadlockModule.hasKeyToPadlock(group.Name, Player, state.targetCharacter)) continue;
            if (DialogClickedInZone(this.canvasCharacter, group.Zone[0], 0.8, 1550, 160, this.canvasCharacter.HeightRatio)) {
                if (this.zoneNamesToSync.includes(group.Name)) this.zoneNamesToSync.splice(this.zoneNamesToSync.indexOf(group.Name), 1);
                else this.zoneNamesToSync.push(group.Name);
            }
        }
    }

    public load(): void {
        const state = this.subscreen.state;
        if (state.mode !== "inspect-padlock") return;

        this.clickListener = this.click.bind(this);
        window.addEventListener("click", this.clickListener);

        if (this.subscreen.saveButtonElement) this.subscreen.saveButtonElement.style.display = "none";

        this.syncingSelectedProfileName = getText("settings.devious_padlock_editor.current_config");
        const { item, owner, ...rest } = state.padlockSettings;
        this.syncingSelectedProfile = {
            padlockSettings: cloneDeep(rest)
        };

        this.subscreen.createContainer({
            x: 1250,
            y: 220,
            width: 30,
            height: 30,
            modules: {
                base: [
                    new StyleModule({
                        background: ZoneBorderColor.CAN_BE_SYNCED,
                        border: "1px solid black"
                    })
                ]
            }
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.zones_you_can_sync"),
            x: 1300,
            y: 220,
            fontSize: 2.5,
            width: 280,
            height: 60
        });

        this.subscreen.createContainer({
            x: 1250,
            y: 300,
            width: 30,
            height: 30,
            modules: {
                base: [
                    new StyleModule({
                        background: ZoneBorderColor.LIMITED,
                        border: "1px solid black"
                    })
                ]
            }
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.zones_you_cant_sync"),
            x: 1300,
            y: 300,
            fontSize: 2.5,
            width: 280,
            height: 90
        });

        this.subscreen.createContainer({
            x: 1250,
            y: 400,
            width: 30,
            height: 30,
            modules: {
                base: [
                    new StyleModule({
                        background: ZoneBorderColor.TO_SYNC,
                        border: "1px solid black"
                    })
                ]
            }
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.zones_to_sync"),
            x: 1300,
            y: 400,
            fontSize: 2.5,
            width: 280,
            height: 60
        });

        this.subscreen.createContainer({
            x: 1250,
            y: 480,
            width: 30,
            height: 30,
            modules: {
                base: [
                    new StyleModule({
                        background: ZoneBorderColor.SYNCED,
                        border: "1px solid black"
                    })
                ]
            }
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.zones_already_synced"),
            x: 1300,
            y: 480,
            fontSize: 2.5,
            width: 280,
            height: 60
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.profile_heading"),
            x: 200,
            y: 220,
            width: 600,
            withBackground: true,
            padding: 2
        });

        this.subscreen.createSelect({
            x: 200,
            y: 325,
            width: 600,
            options: [
                {
                    name: getText("settings.devious_padlock_editor.current_config"),
                    text: getText("settings.devious_padlock_editor.current_config_description")
                },
                ...(
                    modStorage.deviousPadlock?.profiles?.map((c) => ({
                        name: c.name,
                        text: c.name
                    })) ?? []
                )
            ],
            onChange: async (configName) => {
                if (configName === getText("settings.devious_padlock_editor.current_config") || configName === "Current Config") {
                    const { item, owner, ...rest } = state.padlockSettings;
                    this.syncingSelectedProfile.padlockSettings = rest;
                    this.syncingSelectedProfile.settings = undefined;
                    this.syncingSelectedProfileName = configName;
                    return;
                }

                const profile = modStorage.deviousPadlock?.profiles?.find((c) => c.name === configName);
                if (!profile) return;

                const { name, combination, ...rest } = profile;
                let settings: Omit<DeviousPadlockSettings, "item" | "owner"> = {};
                settings = cloneDeep(rest);

                if (combination) {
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

        this.subscreen.createButton({
            text: getText("settings.devious_padlock_editor.sync_padlocks"),
            x: 200,
            y: 815,
            padding: 2,
            onClick: async () => {
                if (this.zoneNamesToSync.length === 0) return;

                const { combination, ...rest } = this.syncingSelectedProfile.padlockSettings;
                const config: DeviousPadlockUpdateData = rest;

                if (this.syncingSelectedProfile.settings?.combination) {
                    config.combinationToLock = {
                        type: this.syncingSelectedProfile.settings.combination.type,
                        value: this.syncingSelectedProfile.settings.combination.value
                    };
                }

                if (!this.syncingSelectedProfile.settings && state.combinationToLock.wasChanged) {
                    config.combinationToLock = {
                        type: state.combinationToLock.type,
                        value: state.combinationToLock.value
                    };
                }

                if (state.targetCharacter.IsPlayer()) {
                    syncPadlockConfigurationWithItemGroups(this.zoneNamesToSync, this.syncingSelectedProfile.padlockSettings);
                } else {
                    messagesManager.sendPacket<SyncPadlockMessageDto>("syncPadlockConfigurations", {
                        groupNames: this.zoneNamesToSync,
                        settings: config
                    });
                }

                this.subscreen.exit();

                toastsManager.success({
                    message: getText("toasts.profile_applied"),
                    duration: 3000
                });
            }
        });

        this.subscreen.createText({
            text: getText("settings.devious_padlock_editor.sync_description"),
            x: 200,
            y: 450,
            width: 800,
            withBorder: true,
            padding: 2
        });

        this.canvasCharacter = CharacterCreate(Player.AssetFamily, CharacterType.NPC, "LC_CanvasCharacter");
        ServerAppearanceLoadFromBundle(
            this.canvasCharacter,
            this.canvasCharacter.AssetFamily,
            ServerAppearanceBundle(state.targetCharacter.Appearance)
        );
        CharacterRefresh(this.canvasCharacter);
    }

    public run(): void {
        const state = this.subscreen.state;
        if (state.mode !== "inspect-padlock") return;

        DrawCharacter(this.canvasCharacter, 1550, 125, 0.85, true);

        for (const group of AssetGroup) {
            if (!Array.isArray(group.Zone)) continue;

            const groupItem = InventoryGet(state.targetCharacter, group.Name);
            if (!groupItem) continue;
            if (!group.IsItem()) continue;
            if (!deviousPadlockModule.hasPadlock(state.targetCharacter, group.Name)) continue;

            let borderColor: string;
            let fillColor: string;

            if (
                deviousPadlockModule.hasKeyToPadlock(group.Name, Player, state.targetCharacter) &&
                (
                    this.syncingSelectedProfile.padlockSettings.baseLock === undefined ||
                    deviousPadlockModule.canUseBasePadlock(Player, state.targetCharacter, state.padlockSettings.owner, this.syncingSelectedProfile.padlockSettings.baseLock)
                ) &&
                (
                    this.syncingSelectedProfile.padlockSettings.minimumRole === undefined ||
                    deviousPadlockModule.canSetKeyHolderMinimumRole(Player, state.targetCharacter, this.syncingSelectedProfile.padlockSettings.minimumRole)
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

            if (deviousPadlockModule.isItemGroupSyncedWithConfig(state.targetCharacter, group.Name, this.syncingSelectedProfile.padlockSettings)) {
                borderColor = ZoneBorderColor.SYNCED;
                fillColor = ZoneFillColor.SYNCED;
            }

            DrawAssetGroupZone(
                this.canvasCharacter,
                group.Zone,
                0.85,
                1550,
                125,
                this.canvasCharacter.HeightRatio,
                borderColor,
                group.Name === state.groupName ? 3 + Math.sin(Date.now() / 200) * 0.85 : 2.5,
                fillColor
            );
        }
    }

    public unload(): void {
        if (this.clickListener) window.removeEventListener("click", this.clickListener);
        if (this.subscreen.saveButtonElement) this.subscreen.saveButtonElement.style.display = "";
    }
}
