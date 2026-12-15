import "reflect-metadata";
import { initStorage, modStorage, syncStorage } from "modules/storage";
import { loadRemoteControl } from "modules/remoteControl";
import { loadSettingsMenu } from "modules/settingsMenu";
import { loadDeviousPadlock } from "modules/deviousPadlock";
import { openDogsChangelogModal } from "modules/changelog";
import { startUpdateChecker } from "modules/updateChecker";
import { bootstrap, waitFor, MOD_DATA } from "zois-core";
import { toastsManager } from "zois-core/toasts";
import { messagesManager } from "zois-core/messaging";
import { DeviousPadlockSubscreen } from "./subscreens/deviousPadlockSubscreen";
import { MainSubscreen } from "subscreens/mainSubscreen";
import { RemoteControlSubscreen } from "subscreens/remoteControlSubscreen";
import { ProfilesSubscreen } from "subscreens/profilesSubscreen";
import { loadDialogs } from "modules/dialogs";
import { logger } from "zois-core/logging";
import { getText } from "zois-core/localization";
import { GITHUB_REPO_URL, MOD_VERSION } from "src/constants";

let hasInitialized = false;
let hasShownDuplicateDogsWarning = false;

/**
 * Resolves the localization folder relative to the loaded bundle URL so
 * beta builds automatically load /beta/localization instead of main's /localization.
 */
function resolveTranslationsFolderPath(): string {
    if (IS_DEV) {
        return "http://localhost:8000/localization";
    }
    try {
        const currentScript = document.currentScript as HTMLScriptElement | null;
        if (currentScript?.src) {
            return new URL("localization", currentScript.src).toString().replace(/\/$/, "");
        }
        for (const script of Array.from(document.scripts)) {
            if (script.src && script.src.includes("adyaaagni.github.io/Devious-Obligate-Great-Stuff")) {
                return new URL("localization", script.src).toString().replace(/\/$/, "");
            }
        }
    } catch {
        // Fallback to default production localization URL
    }
    return "https://adyaaagni.github.io/Devious-Obligate-Great-Stuff/localization";
}

function hasLegacyDogsDetectedBeforeBootstrap(): boolean {
    try {
        const sdk = (window as unknown as { bcModSdk?: { getModsInfo?: () => Array<{ name?: string; fullName?: string; version?: string }> } }).bcModSdk;
        const mods = sdk?.getModsInfo?.();
        if (Array.isArray(mods)) {
            const existingDogs = mods.filter(
                (m) => m?.name === "DOGS" || m?.fullName === "Devious Obligate Great Stuff"
            );
            if (existingDogs.length > 0) return true;
        }
    } catch {
        // Ignore SDK inspection errors
    }
    return false;
}

const legacyDogsPresentAtStart = hasLegacyDogsDetectedBeforeBootstrap();

function isOldOrDuplicateDogsActive(): boolean {
    if (legacyDogsPresentAtStart) return true;

    try {
        const sdk = (window as unknown as { bcModSdk?: { getModsInfo?: () => Array<{ name?: string; fullName?: string; version?: string }> } }).bcModSdk;
        const mods = sdk?.getModsInfo?.();
        if (Array.isArray(mods)) {
            const dogsMods = mods.filter(
                (m) => m?.name === "DOGS" || m?.fullName === "Devious Obligate Great Stuff"
            );
            if (dogsMods.length > 1 || dogsMods.some((m) => m.version && m.version !== MOD_VERSION)) {
                return true;
            }
        }
    } catch {
        // Ignore SDK inspection errors
    }

    try {
        const rawFusam = window.localStorage?.getItem("fusam.settings");
        if (rawFusam) {
            const parsed = JSON.parse(rawFusam) as {
                enabledDistribution?: Record<string, unknown>;
                addons?: Record<string, unknown>;
            };
            const distVal = parsed?.enabledDistribution?.DOGS ?? parsed?.enabledDistribution?.dogs;
            if (
                typeof distVal === "string" &&
                distVal.trim() !== "" &&
                !["off", "none", "disabled"].includes(distVal.toLowerCase())
            ) {
                return true;
            }
            if (distVal === true) {
                return true;
            }
        }
    } catch {
        // Ignore localStorage parse errors
    }

    try {
        for (const script of Array.from(document.scripts)) {
            const src = (script.src ?? "").toLowerCase();
            if (
                src.includes("furryzoi.github.io/devious-obligate-great-stuff") ||
                src.includes("furryzoi/devious-obligate-great-stuff")
            ) {
                return true;
            }
        }
    } catch {
        // Ignore script inspection errors
    }

    return false;
}

function showDuplicateDogsWarningModal(): void {
    if (hasShownDuplicateDogsWarning || !document.body) return;
    hasShownDuplicateDogsWarning = true;

    const overlay = document.createElement("div");
    overlay.style.position = "fixed";
    overlay.style.inset = "0";
    overlay.style.background = "rgba(0, 0, 0, 0.72)";
    overlay.style.display = "flex";
    overlay.style.alignItems = "center";
    overlay.style.justifyContent = "center";
    overlay.style.zIndex = "100000";
    overlay.style.padding = "20px";
    overlay.style.fontFamily = CommonGetFontName();

    const modal = document.createElement("div");
    modal.style.width = "100%";
    modal.style.maxWidth = "560px";
    modal.style.background = "#ffffff";
    modal.style.borderRadius = "12px";
    modal.style.border = "3px solid #dc2626";
    modal.style.boxShadow = "0 20px 45px rgba(0, 0, 0, 0.45)";
    modal.style.overflow = "hidden";

    const header = document.createElement("div");
    header.style.background = "#dc2626";
    header.style.color = "#ffffff";
    header.style.padding = "16px 22px";
    header.style.fontSize = "20px";
    header.style.fontWeight = "bold";
    header.textContent = "WARNING: Old DOGS Version Still Enabled";
    modal.appendChild(header);

    const body = document.createElement("div");
    body.style.padding = "20px 22px";
    body.style.color = "#111827";
    body.style.fontSize = "16px";
    body.style.lineHeight = "1.55";
    body.style.display = "flex";
    body.style.flexDirection = "column";
    body.style.gap = "12px";

    const p1 = document.createElement("p");
    p1.style.margin = "0";
    p1.style.fontWeight = "bold";
    p1.style.color = "#b91c1c";
    p1.style.background = "#fef2f2";
    p1.style.border = "1px solid #fecaca";
    p1.style.borderRadius = "8px";
    p1.style.padding = "12px 14px";
    p1.textContent = `An older or duplicate version of DOGS is currently active alongside DOGS ${MOD_VERSION}. Running both versions at the same time causes conflicts and padlock bugs.`;

    const p2 = document.createElement("p");
    p2.style.margin = "0";
    p2.textContent = "Please open FUSAM, disable the old DOGS addon there, and reload Bondage Club (F5).";

    body.appendChild(p1);
    body.appendChild(p2);
    modal.appendChild(body);

    const footer = document.createElement("div");
    footer.style.display = "flex";
    footer.style.justifyContent = "flex-end";
    footer.style.padding = "14px 22px 20px";
    footer.style.background = "#f9fafb";
    footer.style.borderTop = "1px solid #e5e7eb";

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.textContent = "Understood";
    okBtn.style.padding = "10px 20px";
    okBtn.style.borderRadius = "8px";
    okBtn.style.border = "none";
    okBtn.style.background = "#dc2626";
    okBtn.style.color = "#ffffff";
    okBtn.style.fontSize = "15px";
    okBtn.style.fontWeight = "bold";
    okBtn.style.cursor = "pointer";
    okBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        overlay.remove();
    });

    footer.appendChild(okBtn);
    modal.appendChild(footer);
    overlay.appendChild(modal);
    overlay.addEventListener("click", (e) => e.stopPropagation());

    document.body.appendChild(overlay);
}

function checkAndWarnDuplicateDogs(): void {
    if (isOldOrDuplicateDogsActive()) {
        showDuplicateDogsWarningModal();
    }
}

bootstrap({
    name: "DOGS",
    fullName: "Devious Obligate Great Stuff",
    key: "DOGS",
    version: MOD_VERSION,
    repository: GITHUB_REPO_URL,
    fontFamily: CommonGetFontName(),
    subscreens: {
        DeviousPadlockSubscreen,
        ProfilesSubscreen,
        MainSubscreen,
        RemoteControlSubscreen
    },
    localization: {
        locales: {
            default: "en",
            supported: ["en"]
        },
        translationsFolderPath: resolveTranslationsFolderPath()
    },
    onReady: initializeDOGS
});

function initializeDOGS(): void {
    if (hasInitialized) return;
    hasInitialized = true;

    initStorage();
    loadSettingsMenu();
    loadDialogs();
    loadRemoteControl();
    void loadDeviousPadlock();
    startUpdateChecker();
    logger.log(`Ready! ${MOD_VERSION}`);
    toastsManager.success({
        title: getText("toasts.mod_loaded", { name: "DOGS" }),
        message: MOD_VERSION,
        duration: 4000
    });

    // Check immediately and again shortly after in case FUSAM finishes loading asynchronously
    checkAndWarnDuplicateDogs();
    window.setTimeout(checkAndWarnDuplicateDogs, 3000);

    if (modStorage.version !== MOD_DATA.version) {
        waitFor(() => !!document.getElementById("InputChat")).then(() => {
            modStorage.version = MOD_DATA.version;
            syncStorage();
            const text = document.createElement("p");
            text.style.margin = "0";
            text.style.cursor = "pointer";
            text.textContent = `DOGS (${MOD_VERSION}) was updated, click here to read changelog`;
            text.onclick = openDogsChangelogModal;
            messagesManager.sendLocal(text);
        });
    }
}
