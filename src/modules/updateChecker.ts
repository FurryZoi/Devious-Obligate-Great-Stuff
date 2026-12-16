import { MOD_VERSION } from "src/constants";
import { logger } from "zois-core/logging";
import { messagesManager } from "zois-core/messaging";
import { toastsManager } from "zois-core/toasts";

const INITIAL_CHECK_DELAY_MS = 45 * 1000;
const CHECK_INTERVAL_MS = 20 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

interface RemoteVersionPayload {
	version?: string;
	builtAt?: string;
}

interface ParsedExperimentalVersion {
	major: number;
	minor: number;
	isBeta: boolean;
}

// Capture the loaded bundle URL synchronously at module evaluation time,
// because document.currentScript is null inside async callbacks like onReady.
const detectedBundleScriptUrl: string | null = captureBundleScriptUrl();

let hasStartedUpdateChecker = false;
let updateCheckIntervalId: number | null = null;
let lastNotifiedVersion: string | null = null;

/**
 * Attempts to detect the script URL that loaded this DOGS bundle so Main and Beta
 * automatically check their own version.json endpoint.
 */
function captureBundleScriptUrl(): string | null {
	try {
		const currentScript = document.currentScript as HTMLScriptElement | null;
		if (currentScript?.src) {
			return currentScript.src;
		}
		for (const script of Array.from(document.scripts)) {
			if (script.src && script.src.includes("adyaaagni.github.io/Devious-Obligate-Great-Stuff")) {
				return script.src;
			}
		}
	} catch {
		// Ignore DOM script inspection errors
	}
	return null;
}

/**
 * Resolves the exact version.json URL for this Experimental channel (Main vs. Beta).
 */
function resolveVersionJsonUrl(): string {
	try {
		if (detectedBundleScriptUrl) {
			return new URL("version.json", detectedBundleScriptUrl).toString();
		}
	} catch {
		// Fall through to deterministic channel URL
	}

	const isBetaBuild = /beta/i.test(MOD_VERSION);
	return isBetaBuild
		? "https://adyaaagni.github.io/Devious-Obligate-Great-Stuff/beta/version.json"
		: "https://adyaaagni.github.io/Devious-Obligate-Great-Stuff/version.json";
}

/**
 * Parses an Experimental version string such as "Experimental 1.05" or "Experimental 1.05-beta".
 * Uses a strictly anchored regex so untrusted version.json payloads can never inject HTML/XSS.
 */
function parseExperimentalVersion(rawVersion: string): ParsedExperimentalVersion | null {
	const match = /^experimental\s+(\d{1,3})\.(\d{1,4})(?:-(beta))?$/i.exec(rawVersion.trim());
	if (!match) return null;

	const major = Number.parseInt(match[1], 10);
	const minor = Number.parseInt(match[2], 10);
	if (!Number.isFinite(major) || !Number.isFinite(minor)) return null;

	return {
		major,
		minor,
		isBeta: Boolean(match[3])
	};
}

/**
 * Returns true only when remoteVersion is strictly newer than localVersion.
 * Prevents stale CDN caches from ever prompting a downgrade.
 */
function isRemoteVersionNewer(remoteVersion: string, localVersion: string): boolean {
	const remote = parseExperimentalVersion(remoteVersion);
	const local = parseExperimentalVersion(localVersion);
	if (!remote || !local) return false;

	if (remote.major !== local.major) return remote.major > local.major;
	if (remote.minor !== local.minor) return remote.minor > local.minor;
	// Stable release (e.g. 1.05) is newer than the matching beta (1.05-beta)
	return local.isBeta && !remote.isBeta;
}

/**
 * Displays a one-time non-intrusive update notice (toast + local chat message if in a room).
 */
function notifyUpdateAvailable(remoteVersion: string): void {
	const safeRemoteVersion = parseExperimentalVersion(remoteVersion) ? remoteVersion.trim() : null;
	if (!safeRemoteVersion) return;
	if (lastNotifiedVersion === safeRemoteVersion) return;
	lastNotifiedVersion = safeRemoteVersion;

	try {
		toastsManager.success({
			title: "DOGS Update Available",
			message: `${safeRemoteVersion} is now live! Reload Bondage Club (F5) when convenient.`,
			duration: 8000
		});
	} catch (error) {
		logger.warn("Failed to show update toast:", error);
	}

	try {
		if (typeof ServerPlayerIsInChatRoom === "function" && ServerPlayerIsInChatRoom()) {
			const notice = document.createElement("p");
			notice.style.margin = "0";
			notice.style.color = "#92400e";
			notice.style.fontWeight = "bold";
			notice.textContent = `DOGS Update Available: ${safeRemoteVersion} is now live (you are currently on ${MOD_VERSION}). Please reload Bondage Club (F5) when convenient to update.`;
			messagesManager.sendLocal(notice);
		}
	} catch (error) {
		logger.warn("Failed to post local update notice:", error);
	}
}

/**
 * Fetches version.json from the current Experimental channel and checks for a newer version.
 * Fails silently on network/CORS issues so gameplay is never interrupted.
 */
async function checkForDogsUpdate(): Promise<void> {
	if (typeof IS_DEV !== "undefined" && IS_DEV) return;

	const versionUrl = resolveVersionJsonUrl();
	const separator = versionUrl.includes("?") ? "&" : "?";
	const requestUrl = `${versionUrl}${separator}t=${Date.now()}`;

	const controller = typeof AbortController === "function" ? new AbortController() : null;
	const timeoutId = controller
		? window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
		: null;

	try {
		const response = await fetch(requestUrl, {
			cache: "no-store",
			signal: controller?.signal
		});
		if (!response.ok) return;

		const payload = (await response.json()) as RemoteVersionPayload;
		const remoteVersion = typeof payload?.version === "string" ? payload.version.trim() : "";
		if (!remoteVersion) return;

		if (isRemoteVersionNewer(remoteVersion, MOD_VERSION)) {
			notifyUpdateAvailable(remoteVersion);
		}
	} catch {
		// Silently ignore offline / transient fetch errors
	} finally {
		if (timeoutId !== null) {
			window.clearTimeout(timeoutId);
		}
	}
}

/**
 * Starts the background update checker for Experimental DOGS builds.
 * Safe to call multiple times; schedules one initial check and periodic 20-minute checks.
 */
export function startUpdateChecker(): void {
	if (hasStartedUpdateChecker) return;
	hasStartedUpdateChecker = true;

	if (typeof IS_DEV !== "undefined" && IS_DEV) return;

	window.setTimeout(() => {
		void checkForDogsUpdate();
	}, INITIAL_CHECK_DELAY_MS);

	updateCheckIntervalId = window.setInterval(() => {
		void checkForDogsUpdate();
	}, CHECK_INTERVAL_MS);
}

/**
 * Stops the periodic update checker timer (utility for cleanup if needed).
 */
export function stopUpdateChecker(): void {
	if (updateCheckIntervalId !== null) {
		window.clearInterval(updateCheckIntervalId);
		updateCheckIntervalId = null;
	}
	hasStartedUpdateChecker = false;
}
