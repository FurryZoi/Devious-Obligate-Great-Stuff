import { BaseSubscreen, u } from "zois-core/ui";
import { modStorage } from "modules/storage";
import { RemoteConnectMinimumRole } from "src/modules/remorph";
import { createElement, Radio } from "lucide";
import { getText } from "zois-core/localization";
import guideConnectingImage from "images/guides/remorph/connecting.png";
import guideEditingImage from "images/guides/remorph/editing.png";
import { AttributesModule, StyleModule } from "zois-core/shard-modules";

const remoteConnectMinimumRolesNames = {
    [RemoteConnectMinimumRole.FRIEND]: () => getText("common.minimum_roles.friend"),
    [RemoteConnectMinimumRole.WHITELIST]: () => getText("common.minimum_roles.whitelist"),
    [RemoteConnectMinimumRole.LOVER]: () => getText("common.minimum_roles.lover"),
    [RemoteConnectMinimumRole.OWNER]: () => getText("common.minimum_roles.owner")
};

const allowedActionsCheckboxes = [
    {
        label: () => getText("settings.remorph.allowed_actions_list.use_remotes"),
        dependsOn: [],
        isChecked: () => !!modStorage.remoteControl?.allowedActions?.useRemotes,
        onChange: (val: boolean) => {
            modStorage.remoteControl ??= {};
            modStorage.remoteControl.allowedActions ??= {};
            modStorage.remoteControl.allowedActions.useRemotes = val;
        }
    },
    {
        label: () => getText("settings.remorph.allowed_actions_list.change_items"),
        dependsOn: [0],
        isChecked: () => !!modStorage.remoteControl?.allowedActions?.changeItems,
        onChange: (val: boolean) => {
            modStorage.remoteControl ??= {};
            modStorage.remoteControl.allowedActions ??= {};
            modStorage.remoteControl.allowedActions.changeItems = val;
        }
    },
    {
        label: () => getText("settings.remorph.allowed_actions_list.import_outfit_from_code"),
        dependsOn: [0, 1],
        isChecked: () => !!modStorage.remoteControl?.allowedActions?.importOutfitFromCode,
        onChange: (val: boolean) => {
            modStorage.remoteControl ??= {};
            modStorage.remoteControl.allowedActions ??= {};
            modStorage.remoteControl.allowedActions.importOutfitFromCode = val;
        }
    }
]

const guide = [
    {
        name: () => getText("settings.remorph.guide.about.name"),
        text: () => getText("settings.remorph.guide.about.description"),
    },

    {
        name: () => getText("settings.remorph.guide.connecting.name"),
        text: () => getText("settings.remorph.guide.connecting.description"),
        image: guideConnectingImage
    },
    {
        name: () => getText("settings.remorph.guide.editing.name"),
        text: () => getText("settings.remorph.guide.editing.description"),
        image: guideEditingImage
    }
];

export class RemorphSubscreen extends BaseSubscreen {
    public get name(): string {
        return getText("settings.remorph.name");
    }

    public get buttonText(): string {
        return getText("settings.remorph.name");
    }

    public get buttonIcon(): SVGElement {
        return createElement(Radio);
    }

    protected onLoad(): void {
        const settingsContainer = this.createFlexContainer({
            x: 100,
            y: 165,
            direction: "column",
            gap: 2,
            width: 850,
            height: 750
        });

        this.createCheckbox({
            text: getText("common.enabled"),
            isChecked: !!modStorage.remoteControl?.state,
            parent: settingsContainer,
            onChange() {
                modStorage.remoteControl ??= {};
                modStorage.remoteControl.state = !modStorage.remoteControl.state;
            },
        });

        this.createCheckbox({
            text: getText("settings.remorph.notify_others"),
            parent: settingsContainer,
            isChecked: modStorage.remoteControl?.notifyOthers ?? true,
            onChange() {
                modStorage.remoteControl ??= {};
                modStorage.remoteControl.notifyOthers = !(modStorage.remoteControl.notifyOthers ?? true);
            },
        });

        this.createText({
            text: getText("settings.remorph.allowed_actions"),
            withBackground: true,
            padding: 1,
            height: 70,
            parent: settingsContainer
        });

        for (const [index, { label, isChecked, onChange, dependsOn }] of allowedActionsCheckboxes.entries()) {
            this.createCheckbox({
                text: label(),
                isChecked: isChecked(),
                onChange: (event) => {
                    if ((event.target as HTMLInputElement).checked) {
                        for (const _index of dependsOn) {
                            const checkbox = allowedActionsCheckboxes[_index];
                            if (!checkbox.isChecked()) {
                                checkbox.onChange(true);
                                const el = document.querySelector<HTMLInputElement>(`[data-allowed-actions-checkbox-index="${_index}"]`);
                                if (el) el.checked = true;
                            }
                        }
                    } else {
                        for (const [_index, checkbox] of allowedActionsCheckboxes.entries()) {
                            if (checkbox.dependsOn.includes(index)) {
                                if (checkbox.isChecked()) {
                                    checkbox.onChange(false);
                                    const el = document.querySelector<HTMLInputElement>(`[data-allowed-actions-checkbox-index="${_index}"]`);
                                    if (el) el.checked = false;
                                }
                            }
                        }
                    }
                    onChange((event.target as HTMLInputElement).checked);
                },
                parent: settingsContainer,
                modules: {
                    base: [
                        new StyleModule({
                            marginLeft: u(2)
                        })
                    ],
                    checkbox: [
                        new AttributesModule({
                            "data-allowed-actions-checkbox-index": index.toString()
                        })
                    ]
                }
            });
        }

        this.createText({
            text: getText("settings.remorph.minimum_role_allowed_to_connect"),
            parent: settingsContainer,
            height: 70,
            withBackground: true,
            padding: 1
        });

        this.createBackNextButton({
            height: 80,
            currentIndex: modStorage.remoteControl?.connectMinimumRole ?? RemoteConnectMinimumRole.FRIEND,
            items: Object.values(RemoteConnectMinimumRole)
                .slice(Object.values(RemoteConnectMinimumRole).length / 2)
                .map((r) => {
                    return [remoteConnectMinimumRolesNames[r as RemoteConnectMinimumRole](), r];
                }),
            parent: settingsContainer,
            onChange: (value) => {
                modStorage.remoteControl ??= {};
                modStorage.remoteControl.connectMinimumRole = value;
            },
        });

        const container = this.createFlexContainer({
            x: 1025,
            y: 165,
            width: 800,
            height: 650,
            scroll: "y",
            direction: "column",
            alignItems: "flex-start",
            gap: 2
        });

        const renderGuide = (index: number) => {
            const item = guide[index];
            container.replaceChildren();

            if (item.image) {
                this.createImage({
                    src: item.image,
                    alt: item.name(),
                    parent: container,
                    modules: {
                        base: [
                            new StyleModule({
                                display: "block",
                                width: "auto",
                                maxWidth: "100%",
                                objectFit: "contain",
                                objectPosition: "left center",
                                alignSelf: "center"
                            })
                        ]
                    }
                });
            }

            this.createText({
                text: item.text(),
                width: 800,
                parent: container
            });
        }

        renderGuide(0);

        this.createBackNextButton({
            x: 1025,
            y: 850,
            width: 800,
            height: 80,
            currentIndex: 0,
            items: guide.map((item, index) => [item.name(), index]),
            onChange(index: number) {
                renderGuide(index);
            }
        });
    }
}