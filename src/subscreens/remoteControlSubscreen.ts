import { BaseSubscreen } from "zois-core/ui";
import { modStorage, syncStorage } from "modules/storage";
import { RemoteConnectMinimumRole } from "modules/remoteControl";
import {
    enforceImmersiveSettings,
    isImmersiveModeEnabled,
    mapPutMinimumRoleToRemoteRole
} from "src/modules/deviousPadlock";
import { getText } from "zois-core/localization";
import { createElement, Radio } from "lucide";
import { MainSubscreen } from "./mainSubscreen";

const remoteMinimumRolesOrder: RemoteConnectMinimumRole[] = [
    RemoteConnectMinimumRole.FRIEND,
    RemoteConnectMinimumRole.WHITELIST,
    RemoteConnectMinimumRole.LOVER,
    RemoteConnectMinimumRole.OWNER
];

const remoteMinimumRolesNames: Record<RemoteConnectMinimumRole, () => string> = {
    [RemoteConnectMinimumRole.FRIEND]: () => getText("common.minimum_roles.friend"),
    [RemoteConnectMinimumRole.WHITELIST]: () => getText("common.minimum_roles.whitelist"),
    [RemoteConnectMinimumRole.LOVER]: () => getText("common.minimum_roles.lover"),
    [RemoteConnectMinimumRole.OWNER]: () => getText("common.minimum_roles.owner")
};

export class RemoteControlSubscreen extends BaseSubscreen {
    public get name(): string {
        return getText("settings.remote_control.name");
    }

    public get buttonText(): string {
        return getText("settings.remote_control.name");
    }

    public get buttonIcon(): SVGElement {
        return createElement(Radio);
    }

    private setElementLocked(el: HTMLElement | null, locked: boolean): void {
        if (!el) return;
        el.classList.toggle("zcDisabled", locked);
        el.style.pointerEvents = locked ? "none" : "";
        el.style.opacity = locked ? "0.6" : "";
        el.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button").forEach((child) => {
            child.disabled = locked;
        });
    }

    public onLoad(): void {
        if (enforceImmersiveSettings()) {
            syncStorage();
        }

        const lockedByImmersive = isImmersiveModeEnabled();

        const enabledCheckboxEl = this.createCheckbox({
            text: getText("settings.enabled"),
            x: 150,
            y: 260,
            width: 750,
            isChecked: lockedByImmersive ? true : Boolean(modStorage.remoteControl?.state),
            isDisabled: () => isImmersiveModeEnabled(),
            onChange: () => {
                if (isImmersiveModeEnabled()) return;
                modStorage.remoteControl.state = !modStorage.remoteControl.state;
                syncStorage();
            }
        });
        this.setElementLocked(enabledCheckboxEl, lockedByImmersive);

        const notifyCheckboxEl = this.createCheckbox({
            text: getText("settings.remote_control.notify_others"),
            x: 150,
            y: 365,
            width: 750,
            isChecked: lockedByImmersive ? true : (modStorage.remoteControl?.notifyOthers ?? true),
            isDisabled: () => isImmersiveModeEnabled(),
            onChange: () => {
                if (isImmersiveModeEnabled()) return;
                modStorage.remoteControl.notifyOthers = !(modStorage.remoteControl.notifyOthers ?? true);
                syncStorage();
            }
        });
        this.setElementLocked(notifyCheckboxEl, lockedByImmersive);

        this.createText({
            text: getText("settings.remote_control.minimum_role_to_connect_remotely"),
            x: 150,
            y: 485,
            width: 800
        });

        const effectiveRole = lockedByImmersive
            ? mapPutMinimumRoleToRemoteRole(modStorage.deviousPadlock?.putMinimumRole)
            : (modStorage.remoteControl?.connectMinimumRole ?? RemoteConnectMinimumRole.FRIEND);
        const currentRoleIndex = Math.max(0, remoteMinimumRolesOrder.indexOf(effectiveRole));

        const roleSelectorEl = this.createBackNextButton({
            x: 150,
            y: 560,
            width: 750,
            height: 80,
            currentIndex: currentRoleIndex,
            items: remoteMinimumRolesOrder.map((role) => [remoteMinimumRolesNames[role](), role]),
            isDisabled: () => isImmersiveModeEnabled(),
            onChange: (value: RemoteConnectMinimumRole) => {
                if (isImmersiveModeEnabled()) return;
                modStorage.remoteControl.connectMinimumRole = value;
                syncStorage();
            }
        });
        this.setElementLocked(roleSelectorEl, lockedByImmersive);

        this.createText({
            text: getText("settings.remote_control.description"),
            x: 1000,
            y: 260,
            width: 850,
            withBackground: true,
            padding: 2
        });

        if (lockedByImmersive) {
            this.createText({
                text: "Locked by Immersive Mode: Remote Control and Notify others stay ON, synced to your preset Devious Padlock minimum role.",
                x: 150,
                y: 690,
                width: 800,
                withBackground: true,
                padding: 2
            });
        }
    }

    protected onExit(): void {
        syncStorage();
    }
}
