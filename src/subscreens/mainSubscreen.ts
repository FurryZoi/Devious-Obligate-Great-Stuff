import { BaseSubscreen } from "zois-core/ui";
import { DeviousPadlockSubscreen } from "./deviousPadlockSubscreen";
import { RemoteControlSubscreen } from "./remoteControlSubscreen";
import { syncStorage } from "modules/storage";
import { MOD_DATA } from "zois-core";
import { StyleModule, TypeModule } from "zois-core/shard-modules";
import { ProfilesSubscreen } from "./profilesSubscreen";
import { Bug, Code2, createElement, GitPullRequest, Languages, PenSquare } from "lucide";
import { getText } from "zois-core/localization";
import { GITHUB_REPO_URL } from "src/constants";
import { showChangelogModal } from "zois-core/changelogs";
import { LocalizationSubscreen } from "zois-core/subscreens/localization";

export class MainSubscreen extends BaseSubscreen {
    public get name(): string {
        return "Devious Obligate Good Stuff";
    }

    public onLoad(): void {
        [
            new DeviousPadlockSubscreen(),
            new ProfilesSubscreen(),
            new RemoteControlSubscreen()
        ].forEach((s, i) => {
            const btn = this.createButton({
                text: s.buttonText,
                x: 220,
                y: 240 + i * 110,
                width: 700,
                padding: 2,
                height: 90,
                icon: s.buttonIcon,
                variant: "playful",
                modules: {
                    text: [
                        new StyleModule({
                            maxWidth: "75%"
                        })
                    ]
                }
            });
            btn.style.fontWeight = "bold";
            btn.addEventListener("click", () => {
                this.setSubscreen(s);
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

    public onExit(): void {
        syncStorage();
        this.setSubscreen(null);
        PreferenceSubscreenExtensionsClear();
    }
}