import { BaseSubscreen } from "zois-core/ui";
import { modStorage } from "modules/storage";
import { CenterModule, StyleModule } from "zois-core/shard-modules";
import { dialogsManager } from "zois-core/dialogs";
import { createElement, Save } from "lucide";
import { getText } from "zois-core/localization";
import { DeviousPadlockEditorSubscreen } from "./deviousPadlockEditor";

export class DeviousPadlockProfilesSubscreen extends BaseSubscreen {
    public get name(): string {
        return getText("settings.devious_padlock_profiles.name");
    }

    public get buttonText(): string {
        return getText("settings.devious_padlock_profiles.name");
    }

    public get buttonIcon(): SVGElement {
        return createElement(Save);
    }

    public onLoad(): void {
        if (
            !modStorage.deviousPadlock?.profiles ||
            modStorage.deviousPadlock.profiles.length === 0
        ) {
            this.createText({
                text: getText("settings.devious_padlock_profiles.profiles_empty"),
                width: 900,
                fontSize: 5,
                modules: {
                    base: [
                        new CenterModule(),
                        new StyleModule({
                            textAlign: "center"
                        })
                    ]
                }
            });
            return;
        }

        const container = this.createContainer({
            x: 200,
            y: 220,
            width: 600,
            height: 600,
            scroll: "y",
            modules: {
                content: [
                    new StyleModule({
                        display: "flex",
                        flexDirection: "column",
                        rowGap: "0.5em"
                    })
                ]
            }
        });

        modStorage.deviousPadlock?.profiles?.forEach((profile) => {
            const row = this.createContainer({
                parent: container,
                modules: {
                    content: [
                        new StyleModule({
                            display: "flex",
                            alignItems: "center",
                            columnGap: "0.5em"
                        })
                    ]
                }
            });

            this.createButton({
                text: profile.name,
                parent: row,
                width: 500,
                height: 80,
                padding: 1,
                onClick: () => {
                    this.setSubscreen(
                        new DeviousPadlockEditorSubscreen({
                            mode: "edit-profile",
                            profile
                        })
                    );
                }
            });

            this.createButton({
                icon: "Icons/Trash.png",
                parent: row,
                width: 80,
                height: 80,
                onClick: async () => {
                    const result = await dialogsManager.confirm({
                        message: getText("dialogs.confirm_config_deleting"),
                    });
                    if (result) {
                        modStorage.deviousPadlock ??= {};
                        modStorage.deviousPadlock.profiles = modStorage.deviousPadlock.profiles?.filter((c) => c.name !== profile.name);
                        row.remove();
                        if (modStorage.deviousPadlock.profiles?.length === 0) this.exit();
                    }
                }
            });
        });
    }
}