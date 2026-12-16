import { MOD_VERSION } from "src/constants";

export interface ChangelogSection {
    title: string;
    items: string[];
}

export const CHANGELOG_ENTRIES: ChangelogSection[] = [
    {
        title: "Experimental 1.06 (Security Update)",
        items: [
            "SECURITY UPDATE: Fixed multiple XSS vulnerabilities inherited from legacy DOGS code by strictly validating and sanitizing incoming syncStorage & Remote Control payloads, padlock owner/profile fields, and update-checker version strings.",
            "Switched all local Remote Control chat notifications to safe plain-text DOM nodes so untrusted nicknames or crafted item names can never be parsed as HTML.",
            "Heads-up: Because this security hotfix was rolled out quickly to keep everyone safe, minor unexpected bugs may occur — please report anything unusual so we can fix it right away."
        ]
    },
    {
        title: "Experimental 1.05",
        items: [
            "Added a compact chat action message when syncing Devious Padlocks, listing all actually modified items (no message is posted if nothing changed).",
            "Added a multi-line Hint field (up to 500 characters) for both Password and PIN padlocks, automatically hidden from the wearer while blind.",
            "Added an optional Multi-Step Unlock (2FA) toggle requiring BOTH unlock permission and the Password/PIN to unlock (the lock creator remains exempt).",
            "Added an optional 'Remove item when timer expires' checkbox next to Unlock Time so locked items can automatically come off when their timer runs out.",
            "You can now place new Devious Padlocks remotely via Remote Control (/connect) if you have permission to lock the target.",
            "Fixed severe lag during Remote Control (/connect) and prevented it from stripping head icons of other mods (e.g. WCE, BCX, DOGS).",
            "Added a silent background update checker (for Experimental DOGS builds only) that notifies you once when a newer release is live."
        ]
    },
    {
        title: "Experimental 1.04",
        items: [
            "Expanded Immersive Mode: locks Devious Padlocks, preset Minimum Role, Remote Control (same role + Notify Others), and the golden room icon.",
            "Lovers Padlock Member Numbers now allow configuring locked items without removing the lock (matching Owner Padlocks), plus cheeky chat notices on unauthorized tampering.",
            "Bugfixes & stability: Full Ownership (Slave Collar) ceremony, Remote Control chat summaries & anti-cheat, leash false-alerts, Immersive Back button, Magic School Rescue, Syncing hitboxes, and general update/performance hardening."
        ]
    },
    {
        title: "Experimental 1.03",
        items: [
            "Added a 'Players in room' quick-select list inside the Key Holders tab so you can add or remove present players with a single click/tap.",
            "Enabled Member Numbers on ALL Base Locks (Exclusive, Lovers, and Owner), manageable strictly by the lock owner (or the wearer's Owner on Owner Padlocks) — allowing authorized DOGS members to configure locked items (such as Chastity Belts) while non-DOGS players remain natively blocked.",
            "Added an optional Immersive Mode checkbox in the Devious Padlock settings menu that locks the Enable switch while wearing an active Devious Padlock.",
            "Added a 'Locked on: <timestamp>' line to the General tab showing when the padlock was placed."
        ]
    },
    {
        title: "Experimental 1.02",
        items: [
            "Fixed a crash when using Remote Control (/connect) in current Bondage Club versions (R134+) and improved Remote Control menu stability.",
            "Fixed an issue where outfits with many Devious Padlocks (e.g. BCX item imports) failed to sync properly by drastically reducing room sync payload size.",
            "Strengthened anti-cheat protection against external mods, covering direct packet bypasses, silent tampering, and unauthorized attempts to free other players.",
            "Expanded the blocked cheat command list and clarified in the Advanced tab that automatic lock reapplying always stays enabled.",
            "Added a subtle golden Devious Padlock badge above DOGS users in chat rooms (red for outdated versions, hover or tap on tablets for version tooltip)."
        ]
    },
    {
        title: "Experimental 1.01",
        items: [
            "Fixed cross-player padlock syncing leaks and hardened packet target & permission validation.",
            "Fixed the Member Numbers editor for Exclusive Padlocks.",
            "Added an Advanced option to block external cheat mod buttons while keeping official safewords working.",
            "Added the legacy lock cleanup button in the main menu and a startup warning for duplicate FUSAM installs."
        ]
    }
];

let activeChangelogOverlay: HTMLElement | null = null;
let activeEscHandler: ((e: KeyboardEvent) => void) | null = null;

function closeDogsChangelogModal(): void {
    if (activeChangelogOverlay) {
        activeChangelogOverlay.remove();
        activeChangelogOverlay = null;
    }
    if (activeEscHandler) {
        window.removeEventListener("keydown", activeEscHandler, true);
        activeEscHandler = null;
    }
}

/**
 * Opens the standalone DOGS changelog modal without relying on zois-core DOM mutation patching.
 */
export function openDogsChangelogModal(): void {
    if (!document.body) return;
    closeDogsChangelogModal();

    const fontName = typeof CommonGetFontName === "function" ? CommonGetFontName() : "sans-serif";

    const overlay = document.createElement("div");
    overlay.style.position = "fixed";
    overlay.style.inset = "0";
    overlay.style.background = "rgba(0, 0, 0, 0.72)";
    overlay.style.display = "flex";
    overlay.style.alignItems = "center";
    overlay.style.justifyContent = "center";
    overlay.style.zIndex = "100000";
    overlay.style.padding = "20px";
    overlay.style.fontFamily = fontName;

    const modal = document.createElement("div");
    modal.style.width = "100%";
    modal.style.maxWidth = "680px";
    modal.style.maxHeight = "85vh";
    modal.style.background = "#ffffff";
    modal.style.borderRadius = "14px";
    modal.style.boxShadow = "0 24px 54px rgba(0, 0, 0, 0.45)";
    modal.style.border = "2px solid #1f2937";
    modal.style.display = "flex";
    modal.style.flexDirection = "column";
    modal.style.overflow = "hidden";

    const header = document.createElement("div");
    header.style.background = "#18181b";
    header.style.color = "#ffffff";
    header.style.padding = "16px 22px";
    header.style.display = "flex";
    header.style.alignItems = "center";
    header.style.justifyContent = "space-between";
    header.style.gap = "12px";

    const title = document.createElement("div");
    title.textContent = `DOGS Changelog — ${MOD_VERSION}`;
    title.style.fontSize = "19px";
    title.style.fontWeight = "bold";

    const closeIconBtn = document.createElement("button");
    closeIconBtn.type = "button";
    closeIconBtn.textContent = "×";
    closeIconBtn.setAttribute("aria-label", "Close changelog");
    closeIconBtn.style.border = "none";
    closeIconBtn.style.background = "transparent";
    closeIconBtn.style.color = "#e5e7eb";
    closeIconBtn.style.fontSize = "26px";
    closeIconBtn.style.lineHeight = "1";
    closeIconBtn.style.cursor = "pointer";
    closeIconBtn.style.padding = "0 4px";
    closeIconBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeDogsChangelogModal();
    });

    header.appendChild(title);
    header.appendChild(closeIconBtn);
    modal.appendChild(header);

    const body = document.createElement("div");
    body.style.padding = "20px 24px";
    body.style.fontSize = "15.5px";
    body.style.lineHeight = "1.55";
    body.style.color = "#1f2937";
    body.style.overflowY = "auto";
    body.style.flex = "1 1 auto";

    for (const section of CHANGELOG_ENTRIES) {
        const heading = document.createElement("h3");
        heading.textContent = section.title;
        heading.style.margin = "0 0 10px 0";
        heading.style.fontSize = "18px";
        heading.style.color = "#111827";
        body.appendChild(heading);

        const list = document.createElement("ul");
        list.style.margin = "0 0 18px 0";
        list.style.paddingLeft = "20px";
        list.style.display = "flex";
        list.style.flexDirection = "column";
        list.style.gap = "8px";

        for (const itemText of section.items) {
            const li = document.createElement("li");
            li.textContent = itemText;
            list.appendChild(li);
        }
        body.appendChild(list);
    }

    modal.appendChild(body);

    const footer = document.createElement("div");
    footer.style.display = "flex";
    footer.style.justifyContent = "flex-end";
    footer.style.padding = "12px 22px 16px";
    footer.style.background = "#f9fafb";
    footer.style.borderTop = "1px solid #e5e7eb";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "Close";
    closeBtn.style.padding = "9px 20px";
    closeBtn.style.borderRadius = "8px";
    closeBtn.style.border = "none";
    closeBtn.style.background = "#18181b";
    closeBtn.style.color = "#ffffff";
    closeBtn.style.fontSize = "14.5px";
    closeBtn.style.fontWeight = "bold";
    closeBtn.style.cursor = "pointer";
    closeBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeDogsChangelogModal();
    });

    footer.appendChild(closeBtn);
    modal.appendChild(footer);
    overlay.appendChild(modal);

    overlay.addEventListener("click", (e) => {
        e.stopPropagation();
        if (e.target === overlay) {
            closeDogsChangelogModal();
        }
    });

    activeEscHandler = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closeDogsChangelogModal();
        }
    };
    window.addEventListener("keydown", activeEscHandler, true);

    document.body.appendChild(overlay);
    activeChangelogOverlay = overlay;
}
