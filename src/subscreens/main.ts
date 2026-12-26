import { BaseSubscreen } from "zois-core/ui";
import { DeviousPadlockSubscreen } from "./deviousPadlock";
import { RemorphSubscreen } from "./remorph";
import { syncStorage } from "modules/storage";
import { MOD_DATA } from "zois-core";
import { StyleModule, TypeModule } from "zois-core/shard-modules";
import { Bug, Code2, createElement, Database, GitPullRequest, Languages, LockKeyhole, PenSquare, Radio } from "lucide";
import { getText } from "zois-core/localization";
import { GITHUB_REPO_URL } from "src/constants";
import { showChangelogModal } from "zois-core/changelogs";
import { LocalizationSubscreen } from "zois-core/subscreens/localization";
import { hookFunction, HookPriority } from "zois-core/patching";
import { StorageSubscreen } from "./storage";


interface SavedPreview {
    appearance: AppearanceBundle
    score: number
}

const navigationButtons: {
    text: () => string
    icon: SVGElement
    navigateTo: new (...args: any[]) => BaseSubscreen;
}[] = [
        {
            text: () => getText("common.devious_padlock"),
            icon: createElement(LockKeyhole),
            navigateTo: DeviousPadlockSubscreen
        },
        {
            text: () => getText("settings.remorph.name"),
            icon: createElement(Radio),
            navigateTo: RemorphSubscreen
        },
        {
            text: () => "Storage",
            icon: createElement(Database),
            navigateTo: StorageSubscreen
        }
    ];

export class MainSubscreen extends BaseSubscreen {
    public get name(): string {
        return "Devious Obligate Good Stuff";
    }

    public static canvasPreview: Character | null = null;
    private static previewLocalStorageKey: string | null = null;
    private static readonly previewCharacterID = "DOGSMainSubscreenPreview";

    public static initCanvasPreview(): void {
        this.previewLocalStorageKey = "dogs_main_subscreen_preview_" + Player.MemberNumber.toString();

        const createPreview = (bundle: AppearanceBundle, drawExpressions = true): Character => {
            const preview = Character.find((c) => c.CharacterID === this.previewCharacterID) ?? CharacterCreate(
                Player.AssetFamily,
                CharacterType.NPC,
                this.previewCharacterID
            );

            const itemsBundle = bundle
                .map(item => ServerBundledItemToAppearanceItem(preview.AssetFamily, item))
                .filter((item): item is Item => item !== null);
            for (const item of itemsBundle) {
                if (item.Property) ValidationDeleteLock(item.Property, false);
            }
            InventoryReplaceAppearance(preview, itemsBundle);

            if (drawExpressions) {
                if (!InventoryGet(preview, "Emoticon")) {
                    InventoryWear(preview, "Emoticon", "Emoticon");
                }

                CharacterSetFacialExpression(preview, "Eyes", "HeartPink");
                CharacterSetFacialExpression(preview, "Emoticon", "Hearts");
            }

            CharacterRefresh(preview, false, false);
            this.canvasPreview = preview;
            return preview;
        };

        const getBondageScore = (): number => {
            let score = 0;

            for (const item of Player.Appearance) {
                if (item.Asset.IsRestraint) score++;
                if (item.Craft) score += 2;
            }

            if (Player.IsGagged()) score += 5;
            if (Player.IsBlind()) score += 5;
            if (!Player.CanInteract()) score += 8;

            return score;
        };

        const loadSavedPreview = (): SavedPreview | null => {
            const compressed = localStorage.getItem(this.previewLocalStorageKey!);
            if (!compressed) return null;

            try {
                const json = LZString.decompressFromBase64(compressed);
                if (!json) return null;

                return JSON.parse(json);
            } catch {
                return null;
            }
        };

        const saved = loadSavedPreview();

        if (saved) {
            createPreview(saved.appearance);
        }

        const update = (): void => {
            const score = getBondageScore();
            const savedScore = loadSavedPreview()?.score ?? 0;
            const savedAppearance = loadSavedPreview()?.appearance;
            const appearance = ServerAppearanceBundle(Player.Appearance);

            if (savedScore === 0 && score === 0) {
                createPreview(appearance, false);
                return;
            }

            if (score > savedScore) {
                localStorage.setItem(
                    this.previewLocalStorageKey!,
                    LZString.compressToBase64(JSON.stringify({
                        appearance,
                        score
                    }))
                );
                createPreview(appearance);
            } else {
                if (savedAppearance === undefined) {
                    createPreview(appearance, false);
                } else {
                    createPreview(savedAppearance);
                }
            }
        };

        update();

        hookFunction("CharacterRefresh", HookPriority.OBSERVE, (args, next) => {
            const result = next(args);
            if (args[0] === Player) {
                update();
            }
            return result;
        });

        hookFunction("DrawArousalMeter", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
            if (args[0] === MainSubscreen.canvasPreview) return;
            return next(args);
        });
    }

    protected onLoad(): void {
        navigationButtons.forEach((b, i) => {
            this.createButton({
                text: b.text(),
                x: 220,
                y: 240 + i * 110,
                width: 700,
                padding: 2,
                height: 90,
                icon: b.icon,
                variant: "playful",
                modules: {
                    text: [
                        new StyleModule({
                            maxWidth: "75%",
                            fontWeight: "bold"
                        })
                    ]
                },
                onClick: () => {
                    this.setSubscreen(new b.navigateTo());
                }
            });
        });

        this.createCard({
            name: getText("common.version"),
            value: MOD_DATA.version,
            anchor: "bottom-right",
            icon: createElement(GitPullRequest),
            x: 80,
            y: 65,
            width: 220,
            modules: {
                value: [
                    new TypeModule({ duration: 850 })
                ]
            }
        });

        this.createButton({
            x: 80,
            y: 200,
            width: 90,
            height: 90,
            anchor: "bottom-right",
            icon: createElement(Bug),
            tooltip: [{
                text: getText("tooltips.report_bug_or_suggest_feature"),
            }],
            href: GITHUB_REPO_URL + "/issues",
            modules: {
                base: [
                    new StyleModule({
                        zIndex: "10"
                    })
                ]
            }
        });

        this.createButton({
            x: 80,
            y: 300,
            width: 90,
            height: 90,
            anchor: "bottom-right",
            icon: createElement(Code2),
            tooltip: [{
                text: getText("tooltips.view_source_code_on_github"),
            }],
            href: GITHUB_REPO_URL,
            modules: {
                base: [
                    new StyleModule({
                        zIndex: "10"
                    })
                ]
            }
        });

        this.createButton({
            x: 80,
            y: 400,
            width: 90,
            height: 90,
            anchor: "bottom-right",
            icon: createElement(PenSquare),
            tooltip: [{
                text: getText("tooltips.view_changelog"),
            }],
            onClick: showChangelogModal
        });

        this.createButton({
            x: 80,
            y: 500,
            width: 90,
            height: 90,
            anchor: "bottom-right",
            icon: createElement(Languages),
            variant: "filled",
            tooltip: [{
                text: getText("tooltips.open_localization_settings"),
            }],
            onClick: () => this.setSubscreen(new LocalizationSubscreen())
        });
    }

    protected onRun(): void {
        const preview = MainSubscreen.canvasPreview;
        if (!preview) return;
        DrawCharacter(preview, 1150, 60, 0.9);
    }

    protected onExit(): void {
        syncStorage();
        this.setSubscreen(null);
        PreferenceSubscreenExtensionsClear();
    }
}