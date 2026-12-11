import { BaseSubscreen } from "zois-core/ui";
import { modStorage } from "modules/storage";
import { PutPadlockMinimumRole } from "src/modules/deviousPadlock";
import { createElement, LockKeyhole } from "lucide";
import { getText } from "zois-core/localization";


const putPadlockMinimumRolesNames = {
    [PutPadlockMinimumRole.PUBLIC]: () => getText("common.minimum_roles.public"),
    [PutPadlockMinimumRole.FRIEND]: () => getText("common.minimum_roles.friend"),
    [PutPadlockMinimumRole.WHITELIST]: () => getText("common.minimum_roles.whitelist"),
    [PutPadlockMinimumRole.LOVER]: () => getText("common.minimum_roles.lover"),
    [PutPadlockMinimumRole.OWNER]: () => getText("common.minimum_roles.owner")
} as const;

export class DeviousPadlockSubscreen extends BaseSubscreen {
    public get name(): string {
        return getText("common.devious_padlock");
    }

    public get buttonText(): string {
        return getText("common.devious_padlock");
    }

    public get buttonIcon(): SVGElement {
        return createElement(LockKeyhole);
    }

    public onLoad(): void {
        this.createCheckbox({
            text: getText("common.enabled"),
            x: 100,
            y: 165,
            isChecked: !!modStorage.deviousPadlock?.state,
            onChange() {
                modStorage.deviousPadlock ??= {};
                modStorage.deviousPadlock.state = !modStorage.deviousPadlock.state;
            },
        });

        this.createText({
            text: getText("settings.devious_padlock.minimum_role_allowed_to_put_padlock"),
            x: 100,
            y: 285,
            width: 700,
            height: 70,
            padding: 1,
            withBackground: true
        });

        this.createBackNextButton({
            x: 100,
            y: 370,
            width: 700,
            height: 80,
            currentIndex: Object.values(PutPadlockMinimumRole).slice(Object.values(PutPadlockMinimumRole).length / 2).indexOf(modStorage.deviousPadlock?.putMinimumRole ?? PutPadlockMinimumRole.PUBLIC),
            items: Object.values(PutPadlockMinimumRole).slice(Object.values(PutPadlockMinimumRole).length / 2).map((r) => {
                return [putPadlockMinimumRolesNames[r as PutPadlockMinimumRole](), r];
            }),
            onChange(value) {
                modStorage.deviousPadlock ??= {};
                modStorage.deviousPadlock.putMinimumRole = value;
            },
        });

        this.createText({
            text: getText("settings.devious_padlock.description"),
            x: 1000,
            y: 250,
            width: 800,
            withBackground: true,
            padding: 2
        });
    }
}