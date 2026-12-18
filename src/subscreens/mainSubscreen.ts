import { BaseSubscreen } from "zois-core/ui";
import { DeviousPadlockSubscreen } from "./deviousPadlockSubscreen";
import { RemoteControlSubscreen } from "./remoteControlSubscreen";
import { modStorage, syncStorage } from "modules/storage";
import { MOD_DATA } from "zois-core";
import { StyleModule, TypeModule } from "zois-core/shard-modules";
import { ProfilesSubscreen } from "./profilesSubscreen";
import { Bug, Code2, createElement, GitPullRequest, PenSquare } from "lucide";
import { getText } from "zois-core/localization";
import { GITHUB_REPO_URL } from "src/constants";
import { openDogsChangelogModal } from "modules/changelog";
import {
    enforceImmersiveSettings,
    isImmersiveModeEnabled,
    removeLegacyDeviousPadlocks
} from "src/modules/deviousPadlock";
import { toastsManager } from "zois-core/toasts";

export class MainSubscreen extends BaseSubscreen {
    private activeModalOverlay: HTMLElement | null = null;

    public get name(): string {
        return "Devious Obligate Great Stuff";
    }

    private closeCleanupModal(): void {
        if (this.activeModalOverlay) {
            this.activeModalOverlay.remove();
            this.activeModalOverlay = null;
        }
    }

    private showConfirmationDialog(options: {
        title: string;
        bodyLines: string[];
        confirmText: string;
        cancelText?: string;
        isRedWarning?: boolean;
        onConfirm: () => void;
    }): void {
        this.closeCleanupModal();

        const overlay = document.createElement("div");
        overlay.style.position = "fixed";
        overlay.style.inset = "0";
        overlay.style.background = "rgba(0, 0, 0, 0.72)";
        overlay.style.display = "flex";
        overlay.style.alignItems = "center";
        overlay.style.justifyContent = "center";
        overlay.style.zIndex = "99999";
        overlay.style.padding = "20px";
        overlay.style.fontFamily = CommonGetFontName();

        const modal = document.createElement("div");
        modal.style.width = "100%";
        modal.style.maxWidth = "560px";
        modal.style.background = "#ffffff";
        modal.style.borderRadius = "12px";
        modal.style.boxShadow = "0 20px 45px rgba(0, 0, 0, 0.4)";
        modal.style.border = options.isRedWarning ? "3px solid #dc2626" : "3px solid #991b1b";
        modal.style.overflow = "hidden";

        const header = document.createElement("div");
        header.style.background = options.isRedWarning ? "#dc2626" : "#991b1b";
        header.style.color = "#ffffff";
        header.style.padding = "16px 22px";
        header.style.fontSize = "20px";
        header.style.fontWeight = "bold";
        header.textContent = options.title;
        modal.appendChild(header);

        const body = document.createElement("div");
        body.style.padding = "20px 22px";
        body.style.display = "flex";
        body.style.flexDirection = "column";
        body.style.gap = "12px";
        body.style.color = "#111827";
        body.style.fontSize = "16px";
        body.style.lineHeight = "1.5";

        options.bodyLines.forEach((line, index) => {
            const p = document.createElement("p");
            p.style.margin = "0";
            if (options.isRedWarning && index === 0) {
                p.style.color = "#b91c1c";
                p.style.fontWeight = "bold";
                p.style.background = "#fef2f2";
                p.style.border = "1px solid #fecaca";
                p.style.borderRadius = "8px";
                p.style.padding = "12px 14px";
            }
            p.textContent = line;
            body.appendChild(p);
        });
        modal.appendChild(body);

        const footer = document.createElement("div");
        footer.style.display = "flex";
        footer.style.justifyContent = "flex-end";
        footer.style.gap = "12px";
        footer.style.padding = "14px 22px 20px";
        footer.style.background = "#f9fafb";
        footer.style.borderTop = "1px solid #e5e7eb";

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.textContent = options.cancelText ?? "Cancel";
        cancelBtn.style.padding = "10px 18px";
        cancelBtn.style.borderRadius = "8px";
        cancelBtn.style.border = "1px solid #d1d5db";
        cancelBtn.style.background = "#ffffff";
        cancelBtn.style.color = "#111827";
        cancelBtn.style.fontSize = "15px";
        cancelBtn.style.fontWeight = "bold";
        cancelBtn.style.cursor = "pointer";
        cancelBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.closeCleanupModal();
        });

        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.textContent = options.confirmText;
        confirmBtn.style.padding = "10px 18px";
        confirmBtn.style.borderRadius = "8px";
        confirmBtn.style.border = "none";
        confirmBtn.style.background = "#dc2626";
        confirmBtn.style.color = "#ffffff";
        confirmBtn.style.fontSize = "15px";
        confirmBtn.style.fontWeight = "bold";
        confirmBtn.style.cursor = "pointer";
        confirmBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.closeCleanupModal();
            options.onConfirm();
        });

        footer.appendChild(cancelBtn);
        footer.appendChild(confirmBtn);
        modal.appendChild(footer);
        overlay.appendChild(modal);

        // Stop clicks on overlay from propagating to Bondage Club canvas
        overlay.addEventListener("click", (e) => {
            e.stopPropagation();
            if (e.target === overlay) {
                this.closeCleanupModal();
            }
        });

        document.body.appendChild(overlay);
        this.activeModalOverlay = overlay;
    }

    private startLegacyPadlockCleanupFlow(): void {
        // Step 1: Red Warning Modal
        this.showConfirmationDialog({
            title: "WARNING: Remove Legacy Devious Padlocks",
            isRedWarning: true,
            bodyLines: [
                "WARNING: This action will immediately unlock and remove ALL legacy Devious Padlocks currently on your character (including locks from older DOGS versions and Experimental 1.0).",
                "New padlocks created with Experimental 1.01+ and regular Bondage Club padlocks will NOT be affected.",
                "Do you want to proceed to the final confirmation?"
            ],
            confirmText: "Continue",
            cancelText: "Cancel",
            onConfirm: () => {
                // Step 2: Final Confirmation Modal
                this.showConfirmationDialog({
                    title: "Final Confirmation",
                    isRedWarning: false,
                    bodyLines: [
                        "Are you absolutely sure you want to remove all legacy Devious Padlocks from your character?",
                        "This action cannot be undone."
                    ],
                    confirmText: "Yes, Remove Legacy Locks",
                    cancelText: "Cancel",
                    onConfirm: () => {
                        const removedCount = removeLegacyDeviousPadlocks();
                        if (removedCount > 0) {
                            toastsManager.success({
                                title: "Legacy Locks Removed",
                                message: `Removed ${removedCount} legacy Devious Padlock${removedCount === 1 ? "" : "s"}.`,
                                duration: 4000
                            });
                        } else {
                            toastsManager.success({
                                title: "No Legacy Locks Found",
                                message: "No legacy Devious Padlocks were found on your character.",
                                duration: 3500
                            });
                        }
                    }
                });
            }
        });
    }

    public onLoad(): void {
        if (enforceImmersiveSettings()) {
            syncStorage();
        }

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

        const lockedByImmersive = isImmersiveModeEnabled();
        const indicatorCheckboxEl = this.createCheckbox({
            text: "Show golden DOGS icon above players in chat rooms",
            x: 220,
            y: 595,
            width: 760,
            isChecked: lockedByImmersive ? true : (modStorage.misc?.showRoomIndicator ?? true),
            isDisabled: () => isImmersiveModeEnabled(),
            onChange() {
                if (isImmersiveModeEnabled()) return;
                modStorage.misc ??= {};
                modStorage.misc.showRoomIndicator = !(modStorage.misc.showRoomIndicator ?? true);
                syncStorage();
            }
        });
        if (lockedByImmersive && indicatorCheckboxEl) {
            indicatorCheckboxEl.classList.add("zcDisabled");
            indicatorCheckboxEl.style.pointerEvents = "none";
            indicatorCheckboxEl.style.opacity = "0.6";
            indicatorCheckboxEl.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button").forEach((child) => {
                child.disabled = true;
            });
        }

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
            variant: "filled",
            tooltip: [{
                text: getText("tooltips.view_changelog"),
            }],
            onClick: openDogsChangelogModal
        });

        // Bondage Club Unlock icon button to safely remove legacy (non-"Honest Lock") Devious Padlocks
        this.createButton({
            x: 80,
            y: 500,
            width: 90,
            height: 90,
            anchor: "bottom-right",
            icon: "Icons/Unlock.png",
            tooltip: [{
                text: "Remove Legacy Devious Padlocks",
            }],
            onClick: () => {
                this.startLegacyPadlockCleanupFlow();
            },
            modules: {
                base: [
                    new StyleModule({
                        zIndex: "10"
                    })
                ]
            }
        });
    }

    protected onExit(): void {
        this.closeCleanupModal();
        syncStorage();
        this.setSubscreen(null);
        PreferenceSubscreenExtensionsClear();
    }
}
