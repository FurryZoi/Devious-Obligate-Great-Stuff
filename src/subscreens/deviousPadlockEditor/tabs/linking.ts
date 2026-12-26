import { BaseDeviousPadlockEditorTab } from "./base";
import { deviousPadlockModule, linkPadlockItemGroups } from "modules/deviousPadlock";
import { messagesManager } from "zois-core/messaging";
import { toastsManager } from "zois-core/toasts";
import { getNickname } from "zois-core";
import { smartGetItemName } from "zois-core/wardrobe";
import { StyleModule } from "zois-core/shard-modules";
import { LinkDeviousPadlocksMessageDto } from "dtos/linkDeviousPadlocksMessage";
import { u } from "zois-core/ui";
import { DeviousPadlockEditorSubscreen } from "..";
import { logger } from "zois-core/logging";

const previewScale = 0.7;
const zoneBorderColor = "black";

const ROOT_PADLOCK_CHARACTER_POS = {
    X: 55,
    Y: 240
}

const LINKED_PADLOCKS_CHARACTER_POS = {
    X: 900,
    Y: 240
}

enum RootPadlockZoneFillColor {
    DEFAULT = "#8080801c",
    SELECTED = "#00cad548",
    AVALIABLE = "#00ff8045",
    LIMITED = "#FF00002B"
}

enum LinkedPadlocksZoneFillColor {
    DEFAULT = "#8080801c",
    SELECTED = "#00cad548",
    AVALIABLE = "#00ff8045",
    LINKED = "#002fff37",
    LIMITED = "#FF00002B"
}

interface PadlockedItemGroup {
    Name: AssetGroupItemName
    Zone: readonly RectTuple[]
}

function darkenHexColor(hex: string, amount = 0.15, defaultAlpha = 0x42): string {
    const normalized = hex.replace("#", "");

    if (normalized.length !== 6 && normalized.length !== 8) return hex;

    const rgb = normalized.slice(0, 6);
    const alpha = normalized.length === 8
        ? parseInt(normalized.slice(6, 8), 16)
        : defaultAlpha;

    const nextAlpha = Math.min(
        255,
        Math.round(alpha + (255 - alpha) * amount)
    );

    return `#${rgb}${nextAlpha.toString(16).padStart(2, "0")}`;
}

export class LinkingDeviousPadlockEditorTab extends BaseDeviousPadlockEditorTab {
    private leftPreview: Character;
    private rightPreview: Character;
    private sourceGroupName: AssetGroupItemName | null = null;
    private targetGroupNames = new Set<AssetGroupItemName>();
    private clickListener: ((e: MouseEvent) => void) | null = null;
    private linkPadlocksButton: HTMLButtonElement | null = null;

    public get name(): string {
        return "Linking (BETA)";
    }

    constructor(subscreen: DeviousPadlockEditorSubscreen) {
        super(subscreen);
        this.leftPreview = this.createPreview("DOGSLinkingLeftPreview");
        this.rightPreview = this.createPreview("DOGSLinkingRightPreview");
        if (this.leftPreview.IsKneeling()) this.leftPreview.HeightModifier = 0;
        if (this.rightPreview.IsKneeling()) this.rightPreview.HeightModifier = 0;
    }

    private createPreview(name: string): Character {
        const state = this.subscreen.state;
        const preview = CharacterCreate(state.targetCharacter.AssetFamily, CharacterType.NPC, name);
        const replaceAppearance = ServerAppearanceBundle(state.targetCharacter.Appearance)
            .map((item) => ServerBundledItemToAppearanceItem(preview.AssetFamily, item))
            .filter((item): item is Item => item !== null);
        for (const item of replaceAppearance) {
            if (item.Property) ValidationDeleteLock(item.Property, false);
        }
        InventoryReplaceAppearance(preview, replaceAppearance);
        CharacterRefresh(preview, false, false);
        return preview;
    }

    private getItemGroups(): PadlockedItemGroup[] {
        return AssetGroup
            .filter((group) => group.IsItem() && Array.isArray(group.Zone))
            .map((group) => ({
                Name: group.Name as AssetGroupItemName,
                Zone: group.Zone!
            }));
    }

    private getPadlockedItemGroups(): PadlockedItemGroup[] {
        const state = this.subscreen.state;
        return this.getItemGroups().filter((group) =>
            !!InventoryGet(state.targetCharacter, group.Name) &&
            deviousPadlockModule.hasPadlock(state.targetCharacter, group.Name)
        );
    }

    private handleClick(e: MouseEvent): void {
        if (e.button !== 0) return;

        const state = this.subscreen.state;
        for (const group of this.getPadlockedItemGroups()) {
            if (group.Zone.some((zone) => DialogClickedInZone(
                this.leftPreview,
                zone,
                previewScale,
                ROOT_PADLOCK_CHARACTER_POS.X,
                ROOT_PADLOCK_CHARACTER_POS.Y,
                1
            ))) {
                if (deviousPadlockModule.canUsePadlockAsRootForLinking(group.Name, Player, state.targetCharacter)) {
                    this.sourceGroupName = group.Name;
                    this.targetGroupNames.clear();
                }
                if (this.linkPadlocksButton) {
                    this.linkPadlocksButton.classList.toggle("zcDisabled", !this.sourceGroupName || this.targetGroupNames.size === 0);
                }
                return;
            }
        }

        if (!this.sourceGroupName) return;
        for (const group of this.getPadlockedItemGroups()) {
            if (!group.Zone.some((zone) => DialogClickedInZone(
                this.rightPreview,
                zone,
                previewScale,
                LINKED_PADLOCKS_CHARACTER_POS.X,
                LINKED_PADLOCKS_CHARACTER_POS.Y,
                1
            ))) continue;

            if (!deviousPadlockModule.canLinkPadlock(this.sourceGroupName, group.Name, Player, state.targetCharacter)) return;
            if (this.targetGroupNames.has(group.Name)) this.targetGroupNames.delete(group.Name);
            else this.targetGroupNames.add(group.Name);
            if (this.linkPadlocksButton) {
                this.linkPadlocksButton.classList.toggle("zcDisabled", !this.sourceGroupName || this.targetGroupNames.size === 0);
            }
            return;
        }
    }

    public load(): void {
        const state = this.subscreen.state;

        this.clickListener = this.handleClick.bind(this);
        window.addEventListener("click", this.clickListener);

        if (this.subscreen.saveButtonElement) this.subscreen.saveButtonElement.style.display = "none";

        this.subscreen.createText({
            text: "Root padlock",
            x: ROOT_PADLOCK_CHARACTER_POS.X,
            y: 145,
            width: 800,
            padding: 1,
            withBackground: true
        });

        this.subscreen.createText({
            text: "Linked padlocks",
            x: LINKED_PADLOCKS_CHARACTER_POS.X,
            y: 145,
            width: 800,
            padding: 1,
            withBackground: true
        });

        const rootPadlockLegend = [
            {
                text: "Root padlocks which you can use for linking",
                borderColor: zoneBorderColor,
                fillColor: RootPadlockZoneFillColor.AVALIABLE
            },
            {
                text: "Root padlock which you selected for linking",
                borderColor: zoneBorderColor,
                fillColor: RootPadlockZoneFillColor.SELECTED
            },
            {
                text: "Root padlocks you can't use for linking due limits",
                borderColor: zoneBorderColor,
                fillColor: RootPadlockZoneFillColor.LIMITED
            }
        ];

        const rootPadlockLegendContainer = this.subscreen.createFlexContainer({
            direction: "column",
            gap: 1,
            x: ROOT_PADLOCK_CHARACTER_POS.X + 400,
            y: 240,
            width: 400,
            height: 400
        });

        rootPadlockLegend.forEach((entry) => {
            const line = this.subscreen.createFlexContainer({
                gap: 1.5,
                parent: rootPadlockLegendContainer
            });

            this.subscreen.createContainer({
                width: 30,
                height: 30,
                parent: line,
                modules: {
                    base: [
                        new StyleModule({
                            background: entry.fillColor,
                            border: `${u(0.35)} solid ${entry.borderColor}`,
                            flexShrink: "0"
                        })
                    ]
                }
            });

            this.subscreen.createText({
                text: entry.text,
                parent: line,
                fontSize: 3,
                modules: {
                    base: [
                        new StyleModule({
                            width: "100%"
                        })
                    ]
                }
            });
        });

        const linkedPadlocksLegend = [
            {
                text: "Padlocks you can link to the selected root padlock",
                borderColor: zoneBorderColor,
                fillColor: LinkedPadlocksZoneFillColor.AVALIABLE
            },
            {
                text: "Padlocks already linked to the selected root padlock",
                borderColor: zoneBorderColor,
                fillColor: LinkedPadlocksZoneFillColor.LINKED
            },
            {
                text: "Padlocks selected for linking to selected root padlock",
                borderColor: zoneBorderColor,
                fillColor: LinkedPadlocksZoneFillColor.SELECTED
            },
            {
                text: "Padlocks you can't link to selected root padlock due limits",
                borderColor: zoneBorderColor,
                fillColor: LinkedPadlocksZoneFillColor.LIMITED
            }
        ];

        const linkedPadlocksLegendContainer = this.subscreen.createFlexContainer({
            direction: "column",
            gap: 1,
            x: LINKED_PADLOCKS_CHARACTER_POS.X + 400,
            y: 240,
            width: 400,
            height: 400
        });

        linkedPadlocksLegend.forEach((entry) => {
            const line = this.subscreen.createFlexContainer({
                gap: 1.5,
                parent: linkedPadlocksLegendContainer
            });

            this.subscreen.createContainer({
                width: 30,
                height: 30,
                parent: line,
                modules: {
                    base: [
                        new StyleModule({
                            background: entry.fillColor,
                            border: `${u(0.35)} solid ${entry.borderColor}`,
                            flexShrink: "0"
                        })
                    ]
                }
            });

            this.subscreen.createText({
                text: entry.text,
                parent: line,
                fontSize: 3,
                modules: {
                    base: [
                        new StyleModule({
                            width: "100%"
                        })
                    ]
                }
            });
        });

        this.linkPadlocksButton = this.subscreen.createButton({
            anchor: "bottom-right",
            x: 90,
            y: 60,
            width: 550,
            padding: 1,
            variant: "filled",
            text: "Link padlocks",
            isDisabled: () => !this.sourceGroupName || this.targetGroupNames.size === 0,
            onClick: () => {
                if (!this.sourceGroupName || this.targetGroupNames.size === 0) return;
                const groupNames = [...this.targetGroupNames];

                if (state.targetCharacter.IsPlayer()) {
                    if (!deviousPadlockModule.canUsePadlockAsRootForLinking(this.sourceGroupName, Player, state.targetCharacter)) return;
                    const validGroupNames = groupNames.filter((groupName) =>
                        deviousPadlockModule.canLinkPadlock(this.sourceGroupName!, groupName, Player, state.targetCharacter)
                    );
                    const linkedGroupNames = linkPadlockItemGroups(this.sourceGroupName, validGroupNames);
                    if (linkedGroupNames.length > 0) {
                        const itemNames = linkedGroupNames
                            .map((groupName) => InventoryGet(Player, groupName))
                            .filter((item): item is Item => !!item)
                            .map((item) => smartGetItemName(item));
                        messagesManager.sendAction(
                            `${getNickname(Player)} linked ${itemNames.join(", ")} to <possessive> padlock settings`
                        );
                    }
                } else {
                    messagesManager.sendPacket<LinkDeviousPadlocksMessageDto>("linkDeviousPadlocks", {
                        sourceGroupName: this.sourceGroupName,
                        groupNames
                    }, state.targetCharacter.MemberNumber);
                }

                this.subscreen.exit();
            }
        });
    }

    public run(): void {
        DrawCharacter(this.leftPreview, ROOT_PADLOCK_CHARACTER_POS.X, ROOT_PADLOCK_CHARACTER_POS.Y, previewScale, {
            respectHeightRatio: false
        });
        DrawCharacter(this.rightPreview, LINKED_PADLOCKS_CHARACTER_POS.X, LINKED_PADLOCKS_CHARACTER_POS.Y, previewScale, {
            respectHeightRatio: false
        });

        const state = this.subscreen.state;
        const sourceRootGroupName = this.sourceGroupName
            ? deviousPadlockModule.getRootPadlockGroupName(state.targetCharacter, this.sourceGroupName)
            : null;

        for (const group of this.getItemGroups()) {
            const selectedSource = group.Name === this.sourceGroupName;
            let fillColor: string;

            const isHovered = group.Zone.some((zone) => {
                const [left, top, width, height] = DialogGetCharacterZone(
                    this.leftPreview,
                    zone,
                    ROOT_PADLOCK_CHARACTER_POS.X,
                    ROOT_PADLOCK_CHARACTER_POS.Y,
                    previewScale,
                    1,
                );

                return MouseHovering(left, top, width, height);
            }) ?? false;

            if (deviousPadlockModule.hasPadlock(state.targetCharacter, group.Name) && deviousPadlockModule.isRootPadlock(state.targetCharacter, group.Name)) {
                if (deviousPadlockModule.canUsePadlockAsRootForLinking(group.Name, Player, state.targetCharacter)) {
                    if (selectedSource) {
                        fillColor = RootPadlockZoneFillColor.SELECTED;
                    } else {
                        fillColor = RootPadlockZoneFillColor.AVALIABLE;
                    }
                } else {
                    fillColor = RootPadlockZoneFillColor.LIMITED;
                }
            } else {
                fillColor = RootPadlockZoneFillColor.DEFAULT;
            }

            if (isHovered) fillColor = darkenHexColor(fillColor, 0.25);

            DrawAssetGroupZone(
                this.leftPreview,
                group.Zone,
                previewScale,
                ROOT_PADLOCK_CHARACTER_POS.X,
                ROOT_PADLOCK_CHARACTER_POS.Y,
                1,
                zoneBorderColor,
                1.5,
                fillColor
            );
        }

        for (const group of this.getItemGroups()) {
            const targetRootGroupName = deviousPadlockModule.getRootPadlockGroupName(state.targetCharacter, group.Name);
            const alreadyLinked = targetRootGroupName === sourceRootGroupName;
            const canLink = deviousPadlockModule.canLinkPadlock(
                this.sourceGroupName!,
                group.Name,
                Player,
                state.targetCharacter
            );
            const selectedTarget = this.targetGroupNames.has(group.Name);
            let fillColor: string;

            const isHovered = group.Zone.some((zone) => {
                const [left, top, width, height] = DialogGetCharacterZone(
                    this.rightPreview,
                    zone,
                    LINKED_PADLOCKS_CHARACTER_POS.X,
                    LINKED_PADLOCKS_CHARACTER_POS.Y,
                    previewScale,
                    1,
                );

                return MouseHovering(left, top, width, height);
            }) ?? false;

            if (deviousPadlockModule.hasPadlock(state.targetCharacter, group.Name) && group.Name !== this.sourceGroupName) {
                if (alreadyLinked) {
                    fillColor = LinkedPadlocksZoneFillColor.LINKED;
                } else {
                    if (canLink) {
                        if (selectedTarget) {
                            fillColor = LinkedPadlocksZoneFillColor.SELECTED;
                        } else {
                            fillColor = LinkedPadlocksZoneFillColor.AVALIABLE;
                        }
                    } else {
                        fillColor = LinkedPadlocksZoneFillColor.LIMITED;
                    }
                }
            } else {
                fillColor = LinkedPadlocksZoneFillColor.DEFAULT;
            }

            if (isHovered) fillColor = darkenHexColor(fillColor, 0.25);

            DrawAssetGroupZone(
                this.rightPreview,
                group.Zone,
                previewScale,
                LINKED_PADLOCKS_CHARACTER_POS.X,
                LINKED_PADLOCKS_CHARACTER_POS.Y,
                1,
                zoneBorderColor,
                1.5,
                fillColor
            );
        }
    }

    public unload(): void {
        if (this.clickListener) window.removeEventListener("click", this.clickListener);
        this.clickListener = null;
        if (this.subscreen.saveButtonElement) this.subscreen.saveButtonElement.style.display = "";
    }
}
