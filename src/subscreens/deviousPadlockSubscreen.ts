import { BaseSubscreen } from "zois-core/ui";
import { modStorage, syncStorage } from "modules/storage";
import {
    enforceImmersiveSettings,
    isImmersiveLockActive,
    isImmersiveModeEnabled,
    PutPadlockMinimumRole
} from "src/modules/deviousPadlock";
import { getText } from "zois-core/localization";
import deviousPadlockImage from "images/devious-padlock.png";
import { MainSubscreen } from "./mainSubscreen";

const putMinimumRolesOrder: PutPadlockMinimumRole[] = [
    PutPadlockMinimumRole.PUBLIC,
    PutPadlockMinimumRole.FRIEND,
    PutPadlockMinimumRole.WHITELIST,
    PutPadlockMinimumRole.LOVER,
    PutPadlockMinimumRole.OWNER
];

const putMinimumRolesNames: Record<PutPadlockMinimumRole, () => string> = {
    [PutPadlockMinimumRole.PUBLIC]: () => getText("common.minimum_roles.public"),
    [PutPadlockMinimumRole.FRIEND]: () => getText("common.minimum_roles.friend"),
    [PutPadlockMinimumRole.WHITELIST]: () => getText("common.minimum_roles.whitelist"),
    [PutPadlockMinimumRole.LOVER]: () => getText("common.minimum_roles.lover"),
    [PutPadlockMinimumRole.OWNER]: () => getText("common.minimum_roles.owner")
};

export class DeviousPadlockSubscreen extends BaseSubscreen {
    public get name(): string {
        return getText("common.devious_padlock");
    }

    public get buttonText(): string {
        return getText("common.devious_padlock");
    }

    public get buttonIcon(): string {
        return deviousPadlockImage;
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

        const immersiveEnabled = isImmersiveModeEnabled();
        const immersiveLockedByPadlock = isImmersiveLockActive();

        // Main Enable Devious Padlocks toggle (forced ON and locked whenever Immersive Mode is enabled)
        const enableCheckboxEl = this.createCheckbox({
            text: "Enable Devious Padlocks",
            x: 150,
            y: 220,
            width: 850,
            isChecked: immersiveEnabled ? true : Boolean(modStorage.deviousPadlock?.state),
            isDisabled: () => isImmersiveModeEnabled(),
            onChange: () => {
                if (isImmersiveModeEnabled()) return;
                modStorage.deviousPadlock.state = !modStorage.deviousPadlock.state;
                syncStorage();
            }
        });
        this.setElementLocked(enableCheckboxEl, immersiveEnabled);

        // Optional user-controlled Immersive Mode toggle (locked itself while wearing an active Devious Padlock)
        const immersiveCheckboxEl = this.createCheckbox({
            text: "Immersive mode (locks DOGS, Remote Control & icon settings)",
            x: 150,
            y: 320,
            width: 1150,
            isChecked: immersiveEnabled,
            isDisabled: () => isImmersiveLockActive(),
            onChange: () => {
                if (isImmersiveLockActive()) return;
                const nextValue = !modStorage.deviousPadlock.immersive;
                modStorage.deviousPadlock.immersive = nextValue;
                if (nextValue) {
                    enforceImmersiveSettings();
                }
                syncStorage();
                this.setSubscreen(new DeviousPadlockSubscreen());
            }
        });
        this.setElementLocked(immersiveCheckboxEl, immersiveLockedByPadlock);

        // Minimum role required for other players to put a Devious Padlock on you (locked while Immersive Mode is ON)
        this.createText({
            text: "Minimum role to put Devious Padlocks on you:",
            x: 150,
            y: 440,
            width: 900
        });

        const currentRole = modStorage.deviousPadlock?.putMinimumRole ?? PutPadlockMinimumRole.PUBLIC;
        const currentRoleIndex = Math.max(0, putMinimumRolesOrder.indexOf(currentRole));

        const roleSelectorEl = this.createBackNextButton({
            x: 150,
            y: 510,
            width: 800,
            height: 80,
            currentIndex: currentRoleIndex,
            items: putMinimumRolesOrder.map((role) => [putMinimumRolesNames[role](), role]),
            isDisabled: () => isImmersiveModeEnabled(),
            onChange: (value: PutPadlockMinimumRole) => {
                if (isImmersiveModeEnabled()) return;
                modStorage.deviousPadlock.putMinimumRole = value;
                syncStorage();
            }
        });
        this.setElementLocked(roleSelectorEl, immersiveEnabled);

        if (immersiveEnabled) {
            this.createText({
                text: immersiveLockedByPadlock
                    ? "Immersive Mode is active while wearing a Devious Padlock: Devious Padlocks, preset Minimum Role, Remote Control (same level + notifications), and the golden DOGS icon are locked until all Devious Padlocks are removed."
                    : "Immersive Mode is ON: Devious Padlocks, preset Minimum Role, Remote Control (same level + notifications), and the golden DOGS icon are enforced and locked. You can still disable Immersive Mode while not wearing a Devious Padlock.",
                x: 150,
                y: 635,
                width: 1150,
                withBackground: true,
                padding: 2
            });
        }
    }

    protected onExit(): void {
        syncStorage();
    }
}
