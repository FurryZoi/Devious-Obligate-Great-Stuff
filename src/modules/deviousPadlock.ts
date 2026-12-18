import { ModStorage, modStorage, SavedItem, syncStorage } from "./storage";
import { colorsEqual, getNickname, getPlayer, MOD_DATA, waitFor } from "zois-core";
import { HookPriority } from "zois-core/patching";
import { safeHookOptional } from "./safeHook";
import { messagesManager } from "zois-core/messaging";
import { getCurrentSubscreen, setSubscreen } from "zois-core/ui";
import deviousPadlockImage from "images/devious-padlock.png";
import { cloneDeep, isEqual } from "lodash-es";
import { DeviousPadlockSettingsSubscreen } from "subscreens/deviousPadlockSettingsSubscreen";
import {
	getRemoteControlTargetMemberNumber,
	markRemoteControlDeviousPadlock,
	RemoteConnectMinimumRole,
	remoteControlIsInteracting,
	unmarkRemoteControlDeviousPadlock
} from "./remoteControl";
import { toastsManager } from "zois-core/toasts";
import { smartGetItemName } from "zois-core/wardrobe";
import { SyncPadlockMessageDto } from "dto/syncPadlockMessageDto";
import { UpdatePadlockMessageDto } from "dto/updatePadlockMessageDto";
import {
	CRAFTING_PARTIAL_KEYS,
	DEVIOUS_PADLOCK_COOLDOWN_TIME,
	DEVIOUS_PADLOCK_ITEM_PROPERTIES_TO_COMPARE,
	DEVIOUS_PADLOCK_MAX_TRIGGER_COUNT,
	DEVIOUS_PADLOCK_MINIMUM_FIRST_TRIGGER_INTERVAL,
	KNOWN_CHEAT_COMMANDS,
	MIN_RECOMMENDED_DOGS_VERSION
} from "src/constants";
import { logger } from "zois-core/logging";
import { getText } from "zois-core/localization";
import { RemovePadlockMessageDto } from "src/dto/removePadlockMessageDto";

// Internal marker for all locks created with Experimental 1.01+ so legacy locks can be safely identified and cleaned up
export const HONEST_LOCK_MARKER = "Honest Lock";
export const MAX_COMBINATION_HINT_LENGTH = 500;

export const deviousPadlock: AssetDefinition.Item = {
	Effect: [],
	Extended: true,
	IsLock: true,
	Name: "DeviousPadlock",
	Time: 10,
	Value: 70,
	Wear: false,
	RemoveTime: 1000,
	DynamicDescription(C) { return getText("common.devious_padlock"); },
};

export enum BasePadlock {
	OWNER = "OwnerPadlock",
	EXCLUSIVE = "ExclusivePadlock",
	LOVERS = "LoversPadlock",
}

export enum PutPadlockMinimumRole {
	PUBLIC = 3,
	FRIEND = 0,
	WHITELIST = 1,
	LOVER = 2,
	OWNER = 4
}

export enum KeyHolderMinimumRole {
	EVERYONE_EXCEPT_WEARER = 0,
	FRIEND = 4,
	WHITELIST = 5,
	FAMILY = 1,
	LOVER = 2,
	OWNER = 3
}

export interface DeviousPadlockUpdateData {
	baseLock?: DeviousPadlockSettings["baseLock"]
	minimumRole?: DeviousPadlockSettings["minimumRole"]
	memberNumbers?: DeviousPadlockSettings["memberNumbers"]
	note?: DeviousPadlockSettings["note"]
	preventCheatCommands?: DeviousPadlockSettings["preventCheatCommands"]
	preventCheatButtons?: DeviousPadlockSettings["preventCheatButtons"]
	unlockTime?: DeviousPadlockSettings["unlockTime"]
	removeItemOnTimerExpire?: DeviousPadlockSettings["removeItemOnTimerExpire"]
	combinationToLock?: {
		type: "PIN-Code" | "password"
		value: string
	}
	combinationToUnlock?: string
	combinationHint?: DeviousPadlockSettings["combinationHint"]
	multiStepUnlock?: DeviousPadlockSettings["multiStepUnlock"]
}

export interface DeviousPadlockSettings {
	item: SavedItem
	owner: number
	lockTag?: string
	lockedAt?: string
	baseLock?: BasePadlock
	minimumRole?: KeyHolderMinimumRole
	memberNumbers?: number[]
	note?: string
	preventCheatCommands?: boolean
	preventCheatButtons?: boolean
	unlockTime?: string
	removeItemOnTimerExpire?: boolean
	combination?: {
		type: "PIN-Code" | "password"
		hash: string
	}
	combinationHint?: string
	multiStepUnlock?: boolean
}

export type SyncablePadlockConfig = Omit<DeviousPadlockSettings, "item" | "owner" | "lockTag" | "lockedAt">;

let deviousPadlockTriggerCooldown: {
	count: number,
	firstTriggerTime: number,
	state: boolean
} = {
	count: 0,
	firstTriggerTime: Date.now(),
	state: false
};

let hasLoadedDeviousPadlock = false;
let isOpeningInspectScreen = false;
let isCheckingDeviousPadlocks = false;
let appearancePushTimer: number | null = null;
let storageSyncTimer: number | null = null;
let suppressSelfSyncUntil = 0;
let dogsInternalActionDepth = 0;
let safewordActiveDepth = 0;
let remoteSyncDepth = 0;
let ownershipCeremonyDepth = 0;
let extendedItemStateCheckDepth = 0;
let lastCheatBypassNoticeTime = 0;
let lastItemTamperNoticeTime = 0;
let legitLeashLeaveUntil = 0;
let lastKnownOwnershipStage: number | null = null;
let lastKnownOwnerMemberNumber: number | null = null;
let hasInstalledCheatCommandKeyGuard = false;
let activeCheatCommandUntil = 0;
let activeCheatCommandTargetNumber: number | null = null;

const pendingRemoteDeviousPadlocks = new Map<AssetGroupItemName, { ownerId: number; expiresAt: number }>();
const missingProtectedLockSince = new Map<AssetGroupItemName, number>();
const activeProtectedSnapshots = new Map<number, Map<AssetGroupItemName, Item>>();
const lastKnownProtectedItems = new Map<number, Map<AssetGroupItemName, Item>>();

const ROOM_LEAVE_CHEAT_COMMANDS = new Set<string>([
	"/quit", "/leave", "/exit", "/leaveroom", "/forceleave", "/kickself",
	"/rejoin", "/lobby", "/mainhall", "/disconnect", "/tp", "/teleport",
	"/join", "/joinroom", "/goto", "/room"
]);

// Commands that may selectively remove unprotected restraints on ANOTHER player while shielding protected slots
const SELECTIVE_REMOTE_REMOVAL_COMMANDS = new Set<string>([
	"/release", "/totalrelease", "/unlock", "/untie", "/free",
	"/unrestrain", "/unbind", "/releaseall", "/unlockall", "/removelocks"
]);

/**
 * Returns true when `target` is the temporary remote character currently opened via /connect.
 */
function isRemoteControlTargetCharacter(target: Character | null | undefined): boolean {
	if (!remoteControlIsInteracting || !target) return false;
	const remoteTargetNum = getRemoteControlTargetMemberNumber();
	return remoteTargetNum !== null && target.MemberNumber === remoteTargetNum;
}

/**
 * Marks internal DOGS unlock/restore operations so our cheat-button blocker never blocks DOGS itself.
 */
export function runDogsInternalAction<T>(fn: () => T): T {
	dogsInternalActionDepth++;
	try {
		return fn();
	} finally {
		dogsInternalActionDepth--;
	}
}

/**
 * Returns true if the local player currently has at least one active Devious Padlock stored.
 */
export function hasActiveDeviousPadlocksOnPlayer(): boolean {
	const itemGroups = modStorage.deviousPadlock?.itemGroups;
	if (!itemGroups) return false;
	return Object.keys(itemGroups).length > 0;
}

/**
 * Returns true whenever the user has enabled Immersive Mode.
 */
export function isImmersiveModeEnabled(): boolean {
	return Boolean(modStorage?.deviousPadlock?.immersive);
}

/**
 * Maps Devious Padlock's PutPadlockMinimumRole to the matching Remote Control minimum role.
 * Because Remote Control has no Public tier, Public maps to Friend.
 */
export function mapPutMinimumRoleToRemoteRole(
	putRole?: PutPadlockMinimumRole
): RemoteConnectMinimumRole {
	switch (putRole ?? PutPadlockMinimumRole.PUBLIC) {
		case PutPadlockMinimumRole.OWNER:
			return RemoteConnectMinimumRole.OWNER;
		case PutPadlockMinimumRole.LOVER:
			return RemoteConnectMinimumRole.LOVER;
		case PutPadlockMinimumRole.WHITELIST:
			return RemoteConnectMinimumRole.WHITELIST;
		case PutPadlockMinimumRole.FRIEND:
		case PutPadlockMinimumRole.PUBLIC:
		default:
			return RemoteConnectMinimumRole.FRIEND;
	}
}

/**
 * Enforces all settings required by Immersive Mode whenever it is turned on:
 * - Devious Padlocks ON
 * - Remote Control ON with Notify Others ON and minimum role synced to Devious Padlock
 * - Golden DOGS chatroom icon ON
 * Returns true if any setting was modified.
 */
export function enforceImmersiveSettings(): boolean {
	if (!modStorage?.deviousPadlock?.immersive) return false;
	let changed = false;

	if (modStorage.deviousPadlock.state !== true) {
		modStorage.deviousPadlock.state = true;
		changed = true;
	}

	const targetRemoteRole = mapPutMinimumRoleToRemoteRole(modStorage.deviousPadlock.putMinimumRole);
	modStorage.remoteControl ??= {};
	if (modStorage.remoteControl.state !== true) {
		modStorage.remoteControl.state = true;
		changed = true;
	}
	if (modStorage.remoteControl.notifyOthers !== true) {
		modStorage.remoteControl.notifyOthers = true;
		changed = true;
	}
	if (modStorage.remoteControl.connectMinimumRole !== targetRemoteRole) {
		modStorage.remoteControl.connectMinimumRole = targetRemoteRole;
		changed = true;
	}

	modStorage.misc ??= {};
	if (modStorage.misc.showRoomIndicator !== true) {
		modStorage.misc.showRoomIndicator = true;
		changed = true;
	}

	return changed;
}

/**
 * Returns true when optional Immersive Mode is enabled and actively locking the Immersive Mode
 * toggle itself because the player is currently wearing at least one Devious Padlock.
 */
export function isImmersiveLockActive(): boolean {
	return (
		Boolean(modStorage?.deviousPadlock?.immersive) &&
		hasActiveDeviousPadlocksOnPlayer()
	);
}

/**
 * Determines whether the given actor is allowed to edit the Member Numbers whitelist on a padlock.
 * Restricted strictly to the lock owner on every Base Lock (and the wearer's Owner on OwnerPadlocks).
 */
export function canManageMemberNumbers(
	actor: Character,
	wearer: Character,
	padlockOwner: number,
	baseLock?: BasePadlock
): boolean {
	if (actor.MemberNumber === padlockOwner) return true;
	if (baseLock === BasePadlock.OWNER && wearer.IsOwnedByCharacter(actor)) return true;
	return false;
}

let goldenDogsBadgeCanvas: HTMLCanvasElement | null = null;
let redDogsBadgeCanvas: HTMLCanvasElement | null = null;
let isBuildingGoldenDogsBadge = false;
let isBuildingRedDogsBadge = false;
let handledByPrimaryOverlayHook = false;
let hasInstalledDogsBadgeTapTracker = false;
let tappedDogsBadgeMemberNumber: number | null = null;
let tappedDogsBadgeUntil = 0;

const dogsBadgeHitboxes = new Map<number, { x: number; y: number; size: number; seenAt: number }>();

/**
 * Returns true if the given DOGS version string predates the minimum recommended version.
 */
function isOutdatedDogsVersion(version?: string): boolean {
	if (!version || typeof version !== "string") return true;
	const match = /experimental\s+(\d+)\.(\d+)/i.exec(version.trim());
	if (!match) return true;
	const major = Number.parseInt(match[1], 10);
	const minor = Number.parseInt(match[2], 10);
	if (!Number.isFinite(major) || !Number.isFinite(minor)) return true;
	return (
		major < MIN_RECOMMENDED_DOGS_VERSION.major ||
		(major === MIN_RECOMMENDED_DOGS_VERSION.major && minor < MIN_RECOMMENDED_DOGS_VERSION.minor)
	);
}

/**
 * Generates and caches a matte-gold (current) or matte-red (outdated) Devious Padlock badge
 * for chatroom overlays with zero per-frame filter overhead.
 */
function getTintedDogsRoomBadge(variant: "gold" | "red"): HTMLCanvasElement | null {
	if (variant === "gold") {
		if (goldenDogsBadgeCanvas) return goldenDogsBadgeCanvas;
		if (isBuildingGoldenDogsBadge) return null;
		isBuildingGoldenDogsBadge = true;
	} else {
		if (redDogsBadgeCanvas) return redDogsBadgeCanvas;
		if (isBuildingRedDogsBadge) return null;
		isBuildingRedDogsBadge = true;
	}

	const img = new Image();
	img.crossOrigin = "anonymous";
	img.onload = () => {
		try {
			const size = 64;
			const pad = 6;
			const drawSize = size - pad * 2;

			const tmp = document.createElement("canvas");
			tmp.width = size;
			tmp.height = size;
			const tmpCtx = tmp.getContext("2d");
			if (!tmpCtx) return;

			tmpCtx.filter = "grayscale(1) contrast(1.08) brightness(1.08)";
			tmpCtx.drawImage(img, pad, pad, drawSize, drawSize);
			tmpCtx.filter = "none";

			const grad = tmpCtx.createLinearGradient(0, pad, size, size - pad);
			if (variant === "gold") {
				grad.addColorStop(0, "#ebd79b");
				grad.addColorStop(0.5, "#c9a354");
				grad.addColorStop(1, "#987431");
			} else {
				grad.addColorStop(0, "#f2a3a3");
				grad.addColorStop(0.5, "#cc4b4b");
				grad.addColorStop(1, "#8c2222");
			}

			tmpCtx.globalCompositeOperation = "source-atop";
			tmpCtx.globalAlpha = 0.54;
			tmpCtx.fillStyle = grad;
			tmpCtx.fillRect(0, 0, size, size);

			tmpCtx.globalCompositeOperation = "color";
			tmpCtx.globalAlpha = 0.92;
			tmpCtx.fillStyle = grad;
			tmpCtx.fillRect(0, 0, size, size);

			tmpCtx.globalCompositeOperation = "destination-in";
			tmpCtx.globalAlpha = 1;
			tmpCtx.drawImage(img, pad, pad, drawSize, drawSize);

			const finalCanvas = document.createElement("canvas");
			finalCanvas.width = size;
			finalCanvas.height = size;
			const finalCtx = finalCanvas.getContext("2d");
			if (!finalCtx) return;

			finalCtx.save();
			finalCtx.shadowColor = "rgba(0, 0, 0, 0.72)";
			finalCtx.shadowBlur = 4;
			finalCtx.shadowOffsetX = 0;
			finalCtx.shadowOffsetY = 1;
			finalCtx.drawImage(tmp, 0, 0);
			finalCtx.restore();

			if (variant === "gold") {
				goldenDogsBadgeCanvas = finalCanvas;
			} else {
				redDogsBadgeCanvas = finalCanvas;
			}
		} catch (error) {
			logger.warn(`Failed to build ${variant} DOGS room badge:`, error);
		}
	};
	img.onerror = () => {
		if (variant === "gold") isBuildingGoldenDogsBadge = false;
		else isBuildingRedDogsBadge = false;
	};
	img.src = deviousPadlockImage;
	return null;
}

function installDogsBadgeTapTracker(): void {
	if (hasInstalledDogsBadgeTapTracker) return;
	hasInstalledDogsBadgeTapTracker = true;

	window.addEventListener("pointerdown", () => {
		const now = Date.now();
		let hitMemberNumber: number | null = null;

		for (const [memberNum, box] of dogsBadgeHitboxes.entries()) {
			if (now - box.seenAt > 1500) {
				dogsBadgeHitboxes.delete(memberNum);
				continue;
			}
			if (typeof MouseIn === "function" && MouseIn(box.x, box.y, box.size, box.size)) {
				hitMemberNumber = memberNum;
				break;
			}
		}

		if (hitMemberNumber !== null) {
			if (tappedDogsBadgeMemberNumber === hitMemberNumber && now < tappedDogsBadgeUntil) {
				tappedDogsBadgeMemberNumber = null;
				tappedDogsBadgeUntil = 0;
			} else {
				tappedDogsBadgeMemberNumber = hitMemberNumber;
				tappedDogsBadgeUntil = now + 4000;
			}
		} else {
			tappedDogsBadgeMemberNumber = null;
			tappedDogsBadgeUntil = 0;
		}
	}, true);
}

function drawDogsRoomIndicator(C: Character, CharX: number, CharY: number, Zoom: number): void {
	if (!C || (!isImmersiveModeEnabled() && modStorage?.misc?.showRoomIndicator === false)) return;
	const hideIconState = (window as unknown as { ChatRoomHideIconState?: number }).ChatRoomHideIconState;
	if (typeof hideIconState === "number" && hideIconState !== 0) return;

	const dogsData = C.IsPlayer() ? modStorage : C.DOGS;
	if (!dogsData) return;

	const versionText = C.IsPlayer()
		? (MOD_DATA.version || modStorage.version || "Active")
		: (dogsData.version || "Active");
	const outdated = !C.IsPlayer() && isOutdatedDogsVersion(dogsData.version);

	const badge = getTintedDogsRoomBadge(outdated ? "red" : "gold");
	if (!badge) return;

	const iconSize = 38 * Zoom;
	const iconX = CharX + 116 * Zoom;
	const iconY = CharY + 72 * Zoom;

	if (typeof C.MemberNumber === "number") {
		dogsBadgeHitboxes.set(C.MemberNumber, { x: iconX, y: iconY, size: iconSize, seenAt: Date.now() });
	}

	const isHovered = typeof MouseIn === "function" && MouseIn(iconX, iconY, iconSize, iconSize);
	const isTapped =
		typeof C.MemberNumber === "number" &&
		tappedDogsBadgeMemberNumber === C.MemberNumber &&
		Date.now() < tappedDogsBadgeUntil;

	MainCanvas.save();
	MainCanvas.globalAlpha = (isHovered || isTapped) ? 1.0 : 0.84;
	MainCanvas.drawImage(badge, iconX, iconY, iconSize, iconSize);
	MainCanvas.restore();

	if (isHovered || isTapped) {
		const label = outdated ? `DOGS • ${versionText} (outdated)` : `DOGS • ${versionText}`;

		MainCanvas.save();
		const fontSize = Math.max(13, Math.round(18 * Zoom));
		MainCanvas.font = `${fontSize}px ${CommonGetFontName()}`;
		const textWidth = MainCanvas.measureText(label).width;
		const boxPadX = 10;
		const boxHeight = fontSize + 10;
		const boxWidth = textWidth + boxPadX * 2;
		const boxX = Math.max(8, Math.min(2000 - boxWidth - 8, iconX + iconSize / 2 - boxWidth / 2));
		const boxY = Math.max(8, iconY - boxHeight - 6);

		MainCanvas.fillStyle = "rgba(18, 16, 14, 0.88)";
		MainCanvas.strokeStyle = outdated ? "rgba(220, 82, 82, 0.9)" : "rgba(212, 175, 95, 0.85)";
		MainCanvas.lineWidth = 1.5;
		const radius = 6;
		MainCanvas.beginPath();
		MainCanvas.moveTo(boxX + radius, boxY);
		MainCanvas.lineTo(boxX + boxWidth - radius, boxY);
		MainCanvas.quadraticCurveTo(boxX + boxWidth, boxY, boxX + boxWidth, boxY + radius);
		MainCanvas.lineTo(boxX + boxWidth, boxY + boxHeight - radius);
		MainCanvas.quadraticCurveTo(boxX + boxWidth, boxY + boxHeight, boxX + boxWidth - radius, boxY + boxHeight);
		MainCanvas.lineTo(boxX + radius, boxY + boxHeight);
		MainCanvas.quadraticCurveTo(boxX, boxY + boxHeight, boxX, boxY + boxHeight - radius);
		MainCanvas.lineTo(boxX, boxY + radius);
		MainCanvas.quadraticCurveTo(boxX, boxY, boxX + radius, boxY);
		MainCanvas.closePath();
		MainCanvas.fill();
		MainCanvas.stroke();

		MainCanvas.fillStyle = outdated ? "#fecaca" : "#f2dfb0";
		MainCanvas.textAlign = "center";
		MainCanvas.textBaseline = "middle";
		MainCanvas.fillText(label, boxX + boxWidth / 2, boxY + boxHeight / 2 + 1);
		MainCanvas.restore();
	}
}

function canBypassBaseLockRestrictionForItem(
	item: Item | undefined,
	lockType: "owner" | "lover"
): boolean {
	if (!item) return false;
	const target = CurrentCharacter ?? Player;
	if (!target || (!target.IsPlayer() && !target.DOGS)) return false;
	const groupName = resolvePadlockGroupName(target, item);
	if (!groupName) return false;
	if (!isDeviousPadlockOrLockedItem(item, target)) return false;

	const settings = getPadlockSettings(target, groupName);
	if (!settings) return false;

	const expectedBaseLock = lockType === "owner" ? BasePadlock.OWNER : BasePadlock.LOVERS;
	const wornItem = item.Asset?.IsLock ? InventoryGet(target, groupName) : item;
	const matchesExpectedBaseLock =
		wornItem?.Property?.LockedBy === expectedBaseLock ||
		settings.baseLock === expectedBaseLock ||
		(item.Asset?.IsLock && item.Asset?.Name === expectedBaseLock);
	if (!matchesExpectedBaseLock) {
		return false;
	}

	// For the padlock item itself (ItemMisc), only bypass BC's Owner/Lover lock restriction
	// when the actor is actually allowed to unlock the padlock (lock creator, Owner, or Lover).
	// For the worn item itself, allow any DOGS keyholder (including Member Numbers) so state editing works.
	if (item.Asset?.IsLock) {
		return canDirectUnlockPadlock(groupName, Player, target);
	}
	return hasKeyToPadlock(groupName, Player, target);
}

/**
 * Returns true when Bondage Club is checking permissions to edit the state/options of a
 * locked item (e.g. inside the "Use" extended item screen, Tighten/Loosen, or Color)
 * rather than checking whether the player is allowed to unlock/remove the padlock itself.
 */
function isConfiguringLockedItemState(
	target: Character | null | undefined,
	item: Item | null | undefined
): boolean {
	if (!target || !item || item.Asset?.IsLock) return false;
	if (extendedItemStateCheckDepth > 0) return true;

	const itemGroupName = item.Asset?.Group?.Name;
	if (!itemGroupName) return false;

	if (
		DialogFocusItem != null &&
		!DialogFocusItem.Asset?.IsLock &&
		DialogFocusItem.Asset?.Group?.Name === itemGroupName &&
		CurrentCharacter?.MemberNumber === target.MemberNumber
	) {
		return true;
	}

	const menuMode = (window as unknown as { DialogMenuMode?: string }).DialogMenuMode;
	if (
		(menuMode === "extended" || menuMode === "tighten" || menuMode === "color") &&
		CurrentCharacter?.MemberNumber === target.MemberNumber &&
		CurrentCharacter?.FocusGroup?.Name === itemGroupName
	) {
		return true;
	}

	return false;
}

function isGroupProtectedFromCheatButtons(
	groupName: AssetGroupItemName | undefined,
	target: Character = Player
): boolean {
	if (!groupName || !target) return false;
	if (target.IsPlayer()) {
		if (!modStorage.deviousPadlock?.state || deviousPadlockTriggerCooldown.state) return false;
		if (!modStorage.deviousPadlock.itemGroups?.[groupName]) return false;
	} else {
		if (!target.DOGS?.deviousPadlock?.state) return false;
		if (!target.DOGS.deviousPadlock.itemGroups?.[groupName]) return false;
	}
	const settings = getPadlockSettings(target, groupName);
	if (!settings?.preventCheatButtons) return false;
	return !canDirectUnlockPadlock(groupName, Player, target);
}

function isGroupProtectedFromCheatCommands(
	groupName: AssetGroupItemName | undefined,
	target: Character = Player
): boolean {
	if (!groupName || !target) return false;
	if (target.IsPlayer()) {
		if (!modStorage.deviousPadlock?.state || deviousPadlockTriggerCooldown.state) return false;
		if (!modStorage.deviousPadlock.itemGroups?.[groupName]) return false;
	} else {
		if (!target.DOGS?.deviousPadlock?.state) return false;
		if (!target.DOGS.deviousPadlock.itemGroups?.[groupName]) return false;
	}
	const settings = getPadlockSettings(target, groupName);
	if (!settings?.preventCheatCommands) return false;
	if (target.IsPlayer()) return true;
	return !canDirectUnlockPadlock(groupName, Player, target);
}

/**
 * Returns true when a specific slot must be protected right now — either because
 * preventCheatButtons is enabled on that slot, or because a cheat command is currently
 * executing against a target whose slot has preventCheatCommands enabled.
 */
function isGroupProtectedNow(
	groupName: AssetGroupItemName | undefined,
	target: Character = Player
): boolean {
	if (isGroupProtectedFromCheatButtons(groupName, target)) return true;
	if (
		Date.now() < activeCheatCommandUntil &&
		(activeCheatCommandTargetNumber === null || target.MemberNumber === activeCheatCommandTargetNumber) &&
		isGroupProtectedFromCheatCommands(groupName, target)
	) {
		return true;
	}
	return false;
}

function hasPreventCheatButtonsActive(target: Character = Player): boolean {
	if (!target) return false;
	if (target.IsPlayer()) {
		if (!modStorage.deviousPadlock?.state || deviousPadlockTriggerCooldown.state) return false;
		const itemGroups = modStorage.deviousPadlock.itemGroups;
		if (!itemGroups) return false;
		for (const rawGroup of Object.keys(itemGroups)) {
			if (isGroupProtectedFromCheatButtons(rawGroup as AssetGroupItemName, Player)) {
				return true;
			}
		}
		return false;
	}
	if (!target.DOGS?.deviousPadlock?.state) return false;
	const remoteGroups = target.DOGS.deviousPadlock.itemGroups;
	if (!remoteGroups) return false;
	for (const rawGroup of Object.keys(remoteGroups)) {
		if (isGroupProtectedFromCheatButtons(rawGroup as AssetGroupItemName, target)) {
			return true;
		}
	}
	return false;
}

function hasAnyProtectedSlotNow(target: Character = Player): boolean {
	if (!target) return false;
	const itemGroups = target.IsPlayer()
		? modStorage.deviousPadlock?.itemGroups
		: target.DOGS?.deviousPadlock?.itemGroups;
	if (!itemGroups) return false;
	for (const rawGroup of Object.keys(itemGroups)) {
		if (isGroupProtectedNow(rawGroup as AssetGroupItemName, target)) {
			return true;
		}
	}
	return false;
}

function hasUnprotectedWornRestraintsOrLocks(target: Character): boolean {
	if (!target || !Array.isArray(target.Appearance)) return false;
	for (const item of target.Appearance) {
		const group = item?.Asset?.Group;
		const groupName = group?.Name as AssetGroupItemName | undefined;
		if (!groupName || !group.IsItem()) continue;
		const isRestraintOrLocked =
			Boolean(item.Property?.LockedBy) ||
			Boolean(item.Asset?.IsRestraint);
		if (!isRestraintOrLocked) continue;
		if (
			!isGroupProtectedFromCheatCommands(groupName, target) &&
			!isGroupProtectedFromCheatButtons(groupName, target)
		) {
			return true;
		}
	}
	return false;
}

/**
 * Safely clones a Bondage Club appearance item while preserving the exact `Asset`
 * reference required by CommonDrawAppearanceBuild (`item.Asset === Layer.Asset`).
 */
function cloneAppearanceItem(item: Item): Item {
	const canonicalAsset =
		item.Asset?.Group?.Name && item.Asset?.Name
			? (AssetGet(item.Asset.Group.Family, item.Asset.Group.Name, item.Asset.Name) ?? item.Asset)
			: item.Asset;
	const copy: Item = {
		...item,
		Asset: canonicalAsset
	};
	if (item.Color !== undefined) copy.Color = cloneDeep(item.Color);
	if (item.Property !== undefined) copy.Property = cloneDeep(item.Property);
	if (item.Craft !== undefined) copy.Craft = cloneDeep(item.Craft);
	return copy;
}

function refreshProtectedItemsCache(target: Character | null | undefined): void {
	if (!target || typeof target.MemberNumber !== "number" || !Array.isArray(target.Appearance)) return;
	const itemGroups = target.IsPlayer()
		? modStorage.deviousPadlock?.itemGroups
		: target.DOGS?.deviousPadlock?.itemGroups;
	if (!itemGroups) {
		lastKnownProtectedItems.delete(target.MemberNumber);
		return;
	}

	let charCache = lastKnownProtectedItems.get(target.MemberNumber);
	if (!charCache) {
		charCache = new Map<AssetGroupItemName, Item>();
		lastKnownProtectedItems.set(target.MemberNumber, charCache);
	}

	const activeGroups = new Set<AssetGroupItemName>();
	for (const rawGroup of Object.keys(itemGroups)) {
		const groupName = rawGroup as AssetGroupItemName;
		const settings = getPadlockSettings(target, groupName);
		if (!settings || (!settings.preventCheatButtons && !settings.preventCheatCommands)) continue;
		activeGroups.add(groupName);
		const currentItem = InventoryGet(target, groupName);
		if (
			currentItem &&
			currentItem.Asset?.Name === settings.item.name &&
			Boolean(currentItem.Property?.LockedBy)
		) {
			charCache.set(groupName, cloneAppearanceItem(currentItem));
		}
	}

	for (const cachedGroup of [...charCache.keys()]) {
		if (!activeGroups.has(cachedGroup)) {
			charCache.delete(cachedGroup);
		}
	}
}

function snapshotProtectedItems(target: Character): Map<AssetGroupItemName, Item> {
	const snapshots = new Map<AssetGroupItemName, Item>();
	if (!target || !Array.isArray(target.Appearance)) return snapshots;
	const itemGroups = target.IsPlayer()
		? modStorage.deviousPadlock?.itemGroups
		: target.DOGS?.deviousPadlock?.itemGroups;
	if (!itemGroups) return snapshots;

	for (const rawGroup of Object.keys(itemGroups)) {
		const groupName = rawGroup as AssetGroupItemName;
		if (!isGroupProtectedNow(groupName, target)) continue;
		const settings = getPadlockSettings(target, groupName);
		const currentItem = InventoryGet(target, groupName);
		if (
			currentItem &&
			(!settings || currentItem.Asset?.Name === settings.item.name) &&
			Boolean(currentItem.Property?.LockedBy)
		) {
			snapshots.set(groupName, cloneAppearanceItem(currentItem));
		}
	}
	return snapshots;
}

function getProtectedItemBackup(
	target: Character,
	groupName: AssetGroupItemName,
	extraSnapshots?: Map<AssetGroupItemName, Item>
): Item | null {
	const fromExtra = extraSnapshots?.get(groupName);
	if (fromExtra) return cloneAppearanceItem(fromExtra);

	if (typeof target.MemberNumber === "number") {
		const fromActive = activeProtectedSnapshots.get(target.MemberNumber)?.get(groupName);
		if (fromActive) return cloneAppearanceItem(fromActive);

		const fromCache = lastKnownProtectedItems.get(target.MemberNumber)?.get(groupName);
		if (fromCache) return cloneAppearanceItem(fromCache);
	}

	const settings = getPadlockSettings(target, groupName);
	const currentItem = InventoryGet(target, groupName);
	if (
		currentItem &&
		settings &&
		currentItem.Asset?.Name === settings.item.name &&
		Boolean(currentItem.Property?.LockedBy)
	) {
		return cloneAppearanceItem(currentItem);
	}

	if (target.IsPlayer() && settings) {
		const rebuilt = buildRestoredItem(groupName, settings.item);
		if (rebuilt) {
			ensureValidatedDeviousLock(rebuilt, groupName, settings.owner, settings.baseLock);
			return rebuilt;
		}
	}

	return null;
}

/**
 * Selectively restores ONLY protected slots on target.Appearance while leaving all unprotected
 * slots (e.g. items without preventCheatButtons/preventCheatCommands) untouched.
 */
function restoreProtectedSlotsOnCharacter(
	target: Character,
	extraSnapshots?: Map<AssetGroupItemName, Item>
): { tampered: boolean; unrestorable: boolean } {
	if (!target || !Array.isArray(target.Appearance)) {
		return { tampered: false, unrestorable: false };
	}
	const itemGroups = target.IsPlayer()
		? modStorage.deviousPadlock?.itemGroups
		: target.DOGS?.deviousPadlock?.itemGroups;
	if (!itemGroups) return { tampered: false, unrestorable: false };

	let restoredAny = false;
	let unrestorable = false;

	for (const rawGroup of Object.keys(itemGroups)) {
		const groupName = rawGroup as AssetGroupItemName;
		if (!isGroupProtectedNow(groupName, target)) continue;
		const settings = getPadlockSettings(target, groupName);
		if (!settings) continue;

		const currentItem = InventoryGet(target, groupName);
		const isIntact =
			currentItem != null &&
			currentItem.Asset?.Name === settings.item.name &&
			Boolean(currentItem.Property?.LockedBy);

		if (!isIntact) {
			const backup = getProtectedItemBackup(target, groupName, extraSnapshots);
			if (backup) {
				for (let i = target.Appearance.length - 1; i >= 0; i--) {
					if (target.Appearance[i]?.Asset?.Group?.Name === groupName) {
						target.Appearance.splice(i, 1);
					}
				}
				target.Appearance.push(backup);
				restoredAny = true;
			} else {
				unrestorable = true;
			}
		}
	}

	if (restoredAny) {
		runDogsInternalAction(() => CharacterRefresh(target, false));
	}

	return { tampered: restoredAny || unrestorable, unrestorable };
}

/**
 * Selectively patches an appearance bundle so protected slots remain locked while
 * changes to unprotected slots are allowed through.
 */
function sanitizeBundleForProtectedSlots(
	target: Character,
	bundle: Array<{ Group?: string; Name?: string; Property?: ItemPropertiesMinimized }>
): { tampered: boolean; unrestorable: boolean } {
	const itemGroups = target.IsPlayer()
		? modStorage.deviousPadlock?.itemGroups
		: target.DOGS?.deviousPadlock?.itemGroups;
	if (!itemGroups) return { tampered: false, unrestorable: false };

	let restoredAny = false;
	let unrestorable = false;

	for (const rawGroup of Object.keys(itemGroups)) {
		const groupName = rawGroup as AssetGroupItemName;
		if (!isGroupProtectedNow(groupName, target)) continue;
		const settings = getPadlockSettings(target, groupName);
		if (!settings) continue;

		const bundledItem = bundle.find((entry) => entry?.Group === groupName);
		const isIntact =
			bundledItem != null &&
			bundledItem.Name === settings.item.name &&
			Boolean(bundledItem.Property?.LockedBy);

		if (!isIntact) {
			const backup = getProtectedItemBackup(target, groupName);
			if (backup) {
				const packed = ServerAppearanceBundle([backup])[0];
				if (packed) {
					for (let i = bundle.length - 1; i >= 0; i--) {
						if (bundle[i]?.Group === groupName) {
							bundle.splice(i, 1);
						}
					}
					bundle.push(packed as { Group?: string; Name?: string; Property?: ItemPropertiesMinimized });
					restoredAny = true;
					continue;
				}
			}
			unrestorable = true;
		}
	}

	return { tampered: restoredAny || unrestorable, unrestorable };
}

function hasPreventCheatCommandsActive(target: Character = Player, actor: Character = Player): boolean {
	if (!target) return false;
	if (target.IsPlayer()) {
		if (!modStorage.deviousPadlock?.state || deviousPadlockTriggerCooldown.state) return false;
		const itemGroups = modStorage.deviousPadlock.itemGroups;
		if (!itemGroups) return false;
		for (const rawGroup of Object.keys(itemGroups)) {
			const groupName = rawGroup as AssetGroupItemName;
			if (getPadlockSettings(Player, groupName)?.preventCheatCommands) {
				return true;
			}
		}
		return false;
	}
	if (!target.DOGS?.deviousPadlock?.state) return false;
	const remoteGroups = target.DOGS.deviousPadlock.itemGroups;
	if (!remoteGroups) return false;
	for (const rawGroup of Object.keys(remoteGroups)) {
		const groupName = rawGroup as AssetGroupItemName;
		if (
			getPadlockSettings(target, groupName)?.preventCheatCommands &&
			!canDirectUnlockPadlock(groupName, actor, target)
		) {
			return true;
		}
	}
	return false;
}

function isExternalBypassContext(): boolean {
	return (
		dogsInternalActionDepth === 0 &&
		safewordActiveDepth === 0 &&
		remoteSyncDepth === 0 &&
		ownershipCeremonyDepth === 0
	);
}

function isLegitLeashLeaveAllowed(): boolean {
	return Date.now() < legitLeashLeaveUntil;
}

function markLegitLeashLeave(durationMs = 4000): void {
	legitLeashLeaveUntil = Math.max(legitLeashLeaveUntil, Date.now() + durationMs);
}

const CHEAT_BYPASS_TAUNTS_OTHER = [
	(actor: string, victim: string) => `${actor} tried to hack ${victim}'s devious padlock — nice try, cheater, better luck next time!`,
	(actor: string, victim: string) => `${actor} tried to break open ${victim}'s devious padlock, but it just laughed in their face. Pathetic.`,
	(actor: string, victim: string) => `${actor} tried to force ${victim}'s devious padlock open — did you really think cheap cheats would work here?`,
	(actor: string, victim: string) => `${actor} tried to tamper with ${victim}'s devious padlock — hands off, cheater! No key, no mercy.`,
	(actor: string, victim: string) => `${actor} tried to cheat ${victim}'s devious padlock off, only to fail miserably. Keep dreaming.`,
	(actor: string, victim: string) => `${actor} tried to pick ${victim}'s devious padlock with dirty tricks — denied! Stay mad.`
] as const;

const CHEAT_BYPASS_TAUNTS_SELF = [
	(actor: string) => `${actor} tried to hack their own devious padlock — nice try, cheater, you're not going anywhere!`,
	(actor: string) => `${actor} tried to break open their devious padlock, but it snapped shut even tighter. Pathetic.`,
	(actor: string) => `${actor} tried to cheat their way out of a devious padlock — did you really think it would be that easy?`,
	(actor: string) => `${actor} tried to tamper with their devious padlock — denied! Be a good captive and stay locked.`,
	(actor: string) => `${actor} tried to force their devious padlock open with dirty tricks, only to fail miserably.`
] as const;

const CHEAT_COMMAND_TAUNTS = [
	(actor: string, cmd: string) => `${actor} tried to cheat their way out with ${cmd} — nice try, you're staying right where you belong!`,
	(actor: string, cmd: string) => `${actor} tried to hack the devious padlock using ${cmd}, only to get mocked by the lock. Pathetic.`,
	(actor: string, cmd: string) => `${actor} tried using ${cmd} to escape a devious padlock — did you really think cheap tricks would save you?`,
	(actor: string, cmd: string) => `${actor} tried to sneak out with ${cmd} — denied! No key, no escape.`,
	(actor: string, cmd: string) => `${actor} tried to cheat with ${cmd}, but the devious padlock laughed in their face.`
] as const;

const ITEM_TAMPER_REVERT_TAUNTS_OTHER = [
	(actor: string, wearer: string, items: string) => `${actor} tried to mess with ${wearer}'s ${items}, but the devious padlock stubbornly snapped it right back — hands off, no key!`,
	(actor: string, wearer: string, items: string) => `${actor} fumbled with ${wearer}'s ${items}, only for the devious padlock to undo every change with a smug click.`,
	(actor: string, wearer: string, items: string) => `${actor} poked at ${wearer}'s ${items}, but the devious padlock refused to budge — access denied!`,
	(actor: string, wearer: string, items: string) => `${actor} tried to reconfigure ${wearer}'s ${items} without permission, and the devious padlock rolled everything right back.`
] as const;

const ITEM_TAMPER_REVERT_TAUNTS_SELF = [
	(wearer: string, items: string) => `${wearer} tried to tamper with their own ${items}, but the devious padlock smugly snapped it right back.`,
	(wearer: string, items: string) => `${wearer} fumbled with their ${items}, only for the devious padlock to undo every change with a mocking click.`
] as const;

function pickRandomTaunt<T>(taunts: readonly T[]): T {
	return taunts[Math.floor(Math.random() * taunts.length)];
}

function notifyCheatBypassAttempt(_actionLabel: string, target: Character = Player): void {
	const now = Date.now();
	// Throttle notifications so rapid clicks or batch mod loops never trigger ErrorRateLimited
	if (now - lastCheatBypassNoticeTime < 4000) return;
	lastCheatBypassNoticeTime = now;
	if (ServerPlayerIsInChatRoom()) {
		const actor = getNickname(Player);
		if (target.IsPlayer()) {
			messagesManager.sendAction(pickRandomTaunt(CHEAT_BYPASS_TAUNTS_SELF)(actor));
		} else {
			messagesManager.sendAction(pickRandomTaunt(CHEAT_BYPASS_TAUNTS_OTHER)(actor, getNickname(target)));
		}
	}
}

function resolveCommandTargetCharacter(commandArgs: string[]): Character | null {
	if (!Array.isArray(ChatRoomCharacter) || commandArgs.length === 0) return null;
	const firstArg = commandArgs[0]?.trim();
	if (!firstArg) return null;

	if (/^\d+$/.test(firstArg)) {
		const num = Number.parseInt(firstArg, 10);
		const byNumber = ChatRoomCharacter.find((c) => c.MemberNumber === num);
		if (byNumber) return byNumber;
	}

	const lowerArg = firstArg.toLowerCase();
	const byName = ChatRoomCharacter.find((c) => {
		const nick = getNickname(c)?.toLowerCase();
		const name = c.Name?.toLowerCase();
		return nick === lowerArg || name === lowerArg;
	});
	return byName ?? null;
}

function checkAndBlockCheatCommand(rawMessage: unknown): boolean {
	if (typeof rawMessage !== "string") return false;

	const trimmed = rawMessage.trim();
	if (!trimmed.startsWith("/")) return false;

	const parts = trimmed.split(/\s+/);
	const commandWord = parts[0].toLowerCase();
	if (!KNOWN_CHEAT_COMMANDS.includes(commandWord)) return false;

	// Room-leave / teleport commands affect escaping the entire room
	if (ROOM_LEAVE_CHEAT_COMMANDS.has(commandWord)) {
		if (!hasPreventCheatCommandsActive(Player, Player)) return false;
		const now = Date.now();
		if (now - lastCheatBypassNoticeTime >= 1500) {
			lastCheatBypassNoticeTime = now;
			if (ServerPlayerIsInChatRoom()) {
				messagesManager.sendAction(pickRandomTaunt(CHEAT_COMMAND_TAUNTS)(getNickname(Player), commandWord));
			}
		}
		return true;
	}

	const explicitTarget = resolveCommandTargetCharacter(parts.slice(1));
	const target: Character = explicitTarget ?? Player;

	// If the local player is bound/helpless and wears a lock with preventCheatCommands, block them from cheating others too
	if (!target.IsPlayer() && !Player.CanInteract() && hasPreventCheatCommandsActive(Player, Player)) {
		const now = Date.now();
		if (now - lastCheatBypassNoticeTime >= 1500) {
			lastCheatBypassNoticeTime = now;
			if (ServerPlayerIsInChatRoom()) {
				messagesManager.sendAction(pickRandomTaunt(CHEAT_COMMAND_TAUNTS)(getNickname(Player), commandWord));
			}
		}
		return true;
	}

	if (!hasPreventCheatCommandsActive(target, Player)) {
		return false;
	}

	// Only allow selective per-slot shielding for explicit removal commands targeting ANOTHER player
	// who also wears unprotected restraints; ALWAYS block self-commands (like /wardrobe, /release, etc.) outright!
	if (
		!target.IsPlayer() &&
		SELECTIVE_REMOTE_REMOVAL_COMMANDS.has(commandWord) &&
		hasUnprotectedWornRestraintsOrLocks(target)
	) {
		refreshProtectedItemsCache(target);
		activeCheatCommandUntil = Date.now() + 2500;
		activeCheatCommandTargetNumber = typeof target.MemberNumber === "number" ? target.MemberNumber : null;
		return false;
	}

	const now = Date.now();
	if (now - lastCheatBypassNoticeTime >= 1500) {
		lastCheatBypassNoticeTime = now;
		if (ServerPlayerIsInChatRoom()) {
			if (target.IsPlayer()) {
				messagesManager.sendAction(pickRandomTaunt(CHEAT_COMMAND_TAUNTS)(getNickname(Player), commandWord));
			} else {
				messagesManager.sendAction(pickRandomTaunt(CHEAT_BYPASS_TAUNTS_OTHER)(getNickname(Player), getNickname(target)));
			}
		}
	}
	return true;
}

function resolveCharacterFromUpdatePayload(data: Record<string, unknown>): Character | null {
	if (typeof data.MemberNumber === "number") {
		if (data.MemberNumber === Player.MemberNumber) return Player;
		return getPlayer(data.MemberNumber) ?? null;
	}
	if (typeof data.ID === "string" && data.ID !== "") {
		if (Player.OnlineID && data.ID === Player.OnlineID) return Player;
		if (Array.isArray(ChatRoomCharacter)) {
			const found = ChatRoomCharacter.find((c) => c.OnlineID === data.ID);
			if (found) return found;
		}
	}
	return null;
}

/**
 * Capture-phase Enter guard on #InputChat so cheat mods that intercept keydown before
 * ChatRoomSendChat/CommandExecute cannot sneak commands like /wardrobe or /leave past DOGS.
 */
function installCheatCommandKeyGuard(): void {
	if (hasInstalledCheatCommandKeyGuard) return;
	hasInstalledCheatCommandKeyGuard = true;
	window.addEventListener("keydown", (event: KeyboardEvent) => {
		if (event.key !== "Enter" || event.shiftKey) return;
		const activeEl = document.activeElement as (HTMLInputElement | HTMLTextAreaElement | null);
		if (!activeEl || activeEl.id !== "InputChat") return;
		if (checkAndBlockCheatCommand(activeEl.value)) {
			event.preventDefault();
			event.stopImmediatePropagation();
			activeEl.value = "";
		}
	}, true);
}

function scheduleAppearancePush(delayMs = 800): void {
	if (appearancePushTimer !== null) {
		window.clearTimeout(appearancePushTimer);
	}
	appearancePushTimer = window.setTimeout(() => {
		appearancePushTimer = null;
		suppressSelfSyncUntil = Date.now() + 2500;
		runDogsInternalAction(() => {
			if (ServerPlayerIsInChatRoom()) {
				ChatRoomCharacterUpdate(Player);
			} else if (typeof ServerPlayerAppearanceSync === "function") {
				ServerPlayerAppearanceSync();
			}
		});
	}, delayMs);
}

function scheduleStorageSync(delayMs = 800): void {
	if (storageSyncTimer !== null) {
		window.clearTimeout(storageSyncTimer);
	}
	storageSyncTimer = window.setTimeout(() => {
		storageSyncTimer = null;
		syncStorage();
	}, delayMs);
}

function sanitizeMemberNumbers(values?: unknown[]): number[] {
	if (!Array.isArray(values)) return [];
	const unique = new Set<number>();
	for (const raw of values) {
		const parsed = typeof raw === "number" ? raw : Number.parseInt(String(raw), 10);
		if (Number.isInteger(parsed) && parsed >= 0) {
			unique.add(parsed);
		}
	}
	return [...unique];
}

export function isHonestLock(groupName: AssetGroupItemName, target: Character = Player): boolean {
	const entry = target.IsPlayer()
		? modStorage.deviousPadlock?.itemGroups?.[groupName]
		: target.DOGS?.deviousPadlock?.itemGroups?.[groupName];
	return entry?.lockTag === HONEST_LOCK_MARKER;
}

/**
 * Removes all legacy Devious Padlocks from the player (including locks from older DOGS versions
 * and Experimental 1.0), while preserving normal Bondage Club padlocks and new "Honest Lock" padlocks.
 */
export function removeLegacyDeviousPadlocks(): number {
	const itemGroups = modStorage.deviousPadlock?.itemGroups ?? {};
	const legacyGroups = new Set<AssetGroupItemName>();

	// 1. Collect all stored Devious Padlocks that do not carry the "Honest Lock" marker
	for (const rawGroup of Object.keys(itemGroups)) {
		const groupName = rawGroup as AssetGroupItemName;
		const entry = itemGroups[groupName];
		if (!entry) continue;
		if (entry.lockTag !== HONEST_LOCK_MARKER) {
			legacyGroups.add(groupName);
		}
	}

	// 2. Also detect stray/orphaned legacy Devious Padlocks directly on worn items
	for (const item of Player.Appearance) {
		const groupName = item.Asset?.Group?.Name as AssetGroupItemName | undefined;
		if (!groupName) continue;
		const hasDeviousFlag =
			item.Property?.IsDeviousLock === true ||
			(typeof item.Property?.LockMessage === "string" && item.Property.LockMessage.startsWith("\u200b"));
		if (!hasDeviousFlag) continue;
		if (!isHonestLock(groupName, Player)) {
			legacyGroups.add(groupName);
		}
	}

	let removedCount = 0;

	for (const groupName of legacyGroups) {
		const storedEntry = modStorage.deviousPadlock?.itemGroups?.[groupName];
		const currentItem = InventoryGet(Player, groupName);

		if (modStorage.deviousPadlock?.itemGroups?.[groupName]) {
			delete modStorage.deviousPadlock.itemGroups[groupName];
		}
		unsyncItemGroups([groupName], false);
		pendingRemoteDeviousPadlocks.delete(groupName);
		missingProtectedLockSince.delete(groupName);

		let unlockedItem = false;
		if (currentItem) {
			const hasDeviousFlag =
				currentItem.Property?.IsDeviousLock === true ||
				(typeof currentItem.Property?.LockMessage === "string" && currentItem.Property.LockMessage.startsWith("\u200b"));
			const matchesStoredItem =
				storedEntry?.item?.name === currentItem.Asset?.Name &&
				!!currentItem.Property?.LockedBy &&
				Object.values(BasePadlock).includes(currentItem.Property.LockedBy as BasePadlock);

			if (hasDeviousFlag || matchesStoredItem) {
				if (currentItem.Property) {
					delete currentItem.Property.IsDeviousLock;
					delete (currentItem.Property as Record<string, unknown>).HonestLock;
				}
				runDogsInternalAction(() => InventoryUnlock(Player, groupName));
				unlockedItem = true;
			}
		}

		if (storedEntry || unlockedItem) {
			removedCount++;
		}
	}

	// 3. Clean up any orphaned sync entries referencing removed or nonexistent slots
	pruneOrphanedSyncEntries();
	refreshProtectedItemsCache(Player);
	syncStorage();

	if (removedCount > 0) {
		runDogsInternalAction(() => CharacterRefresh(Player, false));
		scheduleAppearancePush(250);
	}

	return removedCount;
}

function pruneOrphanedSyncEntries(): boolean {
	if (!Array.isArray(modStorage.deviousPadlock?.synced)) return false;
	const itemGroups = modStorage.deviousPadlock.itemGroups ?? {};
	let changed = false;

	const cleaned = modStorage.deviousPadlock.synced
		.map((entry) => {
			const originalGroups = Array.isArray(entry.groupNames) ? entry.groupNames : [];
			const filtered = originalGroups.filter((groupName) => Boolean(itemGroups[groupName]));
			if (filtered.length !== originalGroups.length) {
				changed = true;
			}
			return {
				...entry,
				groupNames: filtered
			};
		})
		.filter((entry) => entry.groupNames.length > 0);

	if (cleaned.length !== modStorage.deviousPadlock.synced.length) {
		changed = true;
	}

	modStorage.deviousPadlock.synced = cleaned;
	return changed;
}

export function isDeviousLock(item: Item | null | undefined, target?: Character | null): boolean {
	if (item?.Property?.IsDeviousLock === true) return true;
	if (!item || !target) return false;
	const lockedBy = item.Property?.LockedBy;
	if (!lockedBy || !Object.values(BasePadlock).includes(lockedBy as BasePadlock)) return false;
	const groupName = item.Asset?.Group?.Name as AssetGroupItemName | undefined;
	if (!groupName) return false;
	const settings = getPadlockSettings(target, groupName);
	return settings !== null && settings.item?.name === item.Asset?.Name;
}

function syncRemoteDeviousLockFlags(target: Character | null | undefined): void {
	if (!target || target.IsPlayer() || !target.DOGS?.deviousPadlock) return;
	const itemGroups = target.DOGS.deviousPadlock.itemGroups ?? {};
	for (const item of target.Appearance) {
		const groupName = item.Asset?.Group?.Name as AssetGroupItemName | undefined;
		if (!groupName) continue;
		const lockedBy = item.Property?.LockedBy;
		const isBaseLock = !!lockedBy && Object.values(BasePadlock).includes(lockedBy as BasePadlock);
		const savedEntry = itemGroups[groupName];
		if (isBaseLock && savedEntry && savedEntry.item?.name === item.Asset?.Name) {
			item.Property ??= {};
			item.Property.IsDeviousLock = true;
			if (savedEntry.lockTag === HONEST_LOCK_MARKER) {
				(item.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
			}
		}
	}
}

/**
 * Cleanly removes a previous non-SlaveCollar Devious Padlock on ItemNeck during the
 * Trial -> Full Ownership ceremony so Bondage Club can equip the official SlaveCollar
 * without triggering anti-cheat or restore loops.
 */
function releasePreviousCollarForFullOwnership(announceInRoom: boolean): boolean {
	const itemGroups = modStorage.deviousPadlock?.itemGroups;
	const neckEntry = itemGroups?.ItemNeck;
	if (!neckEntry || neckEntry.item?.name === "SlaveCollar") return false;

	const currentNeckItem = InventoryGet(Player, "ItemNeck");
	let unlockedOldCollar = false;

	delete itemGroups.ItemNeck;
	unsyncItemGroups(["ItemNeck"], false);
	missingProtectedLockSince.delete("ItemNeck");
	pendingRemoteDeviousPadlocks.delete("ItemNeck");

	if (currentNeckItem && currentNeckItem.Asset?.Name !== "SlaveCollar") {
		if (currentNeckItem.Property) {
			delete currentNeckItem.Property.IsDeviousLock;
			delete (currentNeckItem.Property as Record<string, unknown>).HonestLock;
		}
		if (currentNeckItem.Property?.LockedBy) {
			runDogsInternalAction(() => InventoryUnlock(Player, "ItemNeck"));
			unlockedOldCollar = true;
		}
	}

	refreshProtectedItemsCache(Player);
	if (unlockedOldCollar) {
		runDogsInternalAction(() => CharacterRefresh(Player, false));
		scheduleAppearancePush(250);
	}
	scheduleStorageSync(250);

	messagesManager.sendLocal(
		"DOGS: Your previous collar's Devious Padlock was cleanly removed for the Full Ownership (Slave Collar) ceremony. Your Owner can lock your new Slave Collar whenever they wish."
	);
	if (announceInRoom && ServerPlayerIsInChatRoom()) {
		messagesManager.sendAction(
			`The devious padlock on ${getNickname(Player)}'s previous collar was removed for the full ownership ceremony`
		);
	}
	return true;
}

/**
 * Cleans up OwnerPadlocks and SlaveCollar locks live in the room whenever ownership ends,
 * and handles live Trial -> Full Ownership collar transitions.
 */
function syncOwnershipTransitions(fromCeremonyHook = false): void {
	const currStage = typeof Player?.Ownership?.Stage === "number" ? Player.Ownership.Stage : null;
	const currOwner = typeof Player?.Ownership?.MemberNumber === "number" ? Player.Ownership.MemberNumber : null;
	const prevStage = lastKnownOwnershipStage;
	const prevOwner = lastKnownOwnerMemberNumber;

	lastKnownOwnershipStage = currStage;
	lastKnownOwnerMemberNumber = currOwner;

	const itemGroups = modStorage?.deviousPadlock?.itemGroups;
	if (!itemGroups) return;

	// 1. Trial -> Full Ownership transition: release any prior non-SlaveCollar Devious Padlock on ItemNeck
	const transitionedToFullOwnership = currStage === 1 && (prevStage !== 1 || fromCeremonyHook);
	if (transitionedToFullOwnership) {
		releasePreviousCollarForFullOwnership(true);
	}

	// 2. Ownership ended / broken: cleanly unlock any OwnerPadlocks and SlaveCollar locks live
	const ownershipEnded =
		(prevOwner !== null && currOwner === null) ||
		(fromCeremonyHook && Player.IsOwned() === false);
	if (ownershipEnded) {
		const groupsToClear: AssetGroupItemName[] = [];
		for (const rawGroup of Object.keys(itemGroups)) {
			const groupName = rawGroup as AssetGroupItemName;
			const entry = itemGroups[groupName];
			const settings = getPadlockSettings(Player, groupName);
			if (!entry || !settings) continue;
			if (
				settings.baseLock === BasePadlock.OWNER ||
				(groupName === "ItemNeck" && entry.item?.name === "SlaveCollar")
			) {
				groupsToClear.push(groupName);
			}
		}

		if (groupsToClear.length > 0) {
			let unlockedAnyItem = false;
			for (const groupName of groupsToClear) {
				delete itemGroups[groupName];
				unsyncItemGroups([groupName], false);
				missingProtectedLockSince.delete(groupName);
				pendingRemoteDeviousPadlocks.delete(groupName);

				const wornItem = InventoryGet(Player, groupName);
				if (wornItem) {
					const wasDeviousOrOwnerLocked =
						wornItem.Property?.IsDeviousLock === true ||
						wornItem.Property?.LockedBy === BasePadlock.OWNER;
					if (wornItem.Property) {
						delete wornItem.Property.IsDeviousLock;
						delete (wornItem.Property as Record<string, unknown>).HonestLock;
					}
					if (wasDeviousOrOwnerLocked && wornItem.Property?.LockedBy) {
						runDogsInternalAction(() => InventoryUnlock(Player, groupName));
						unlockedAnyItem = true;
					}
				}
			}

			refreshProtectedItemsCache(Player);
			if (unlockedAnyItem) {
				runDogsInternalAction(() => CharacterRefresh(Player, false));
				scheduleAppearancePush(250);
			}
			scheduleStorageSync(250);

			messagesManager.sendLocal(
				"DOGS: Owner Devious Padlock(s) were automatically removed because ownership ended."
			);
			if (ServerPlayerIsInChatRoom()) {
				messagesManager.sendAction(
					`Owner devious padlock(s) on ${getNickname(Player)} were unlocked as ownership ended`
				);
			}
		}
	}
}

function waitForPadlockSettings(
	target: Character,
	groupName: AssetGroupItemName,
	timeoutMs = 1500
): Promise<DeviousPadlockSettings | null> {
	const existing = getPadlockSettings(target, groupName);
	if (existing) return Promise.resolve(existing);

	return new Promise((resolve) => {
		const startTime = Date.now();
		const interval = window.setInterval(() => {
			const settings = getPadlockSettings(target, groupName);
			if (settings) {
				window.clearInterval(interval);
				resolve(settings);
			} else if (Date.now() - startTime >= timeoutMs) {
				window.clearInterval(interval);
				resolve(null);
			}
		}, 100);
	});
}

function tryRegisterPendingRemotePadlock(groupName: AssetGroupItemName): boolean {
	const pending = pendingRemoteDeviousPadlocks.get(groupName);
	if (!pending) return false;
	if (Date.now() > pending.expiresAt) {
		pendingRemoteDeviousPadlocks.delete(groupName);
		return false;
	}
	if (modStorage.deviousPadlock?.itemGroups?.[groupName]) {
		pendingRemoteDeviousPadlocks.delete(groupName);
		return false;
	}
	const currentItem = InventoryGet(Player, groupName);
	const lockedBy = currentItem?.Property?.LockedBy;
	const isBaseLock = !!lockedBy && Object.values(BasePadlock).includes(lockedBy as BasePadlock);
	if (
		currentItem &&
		isBaseLock &&
		(!currentItem.Property?.LockMemberNumber || currentItem.Property.LockMemberNumber === pending.ownerId)
	) {
		currentItem.Property ??= {};
		currentItem.Property.IsDeviousLock = true;
		(currentItem.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
		pendingRemoteDeviousPadlocks.delete(groupName);
		registerDeviousPadlockInModStorage(groupName, pending.ownerId);
		syncStorage();
		return true;
	}
	return false;
}

function normalizePropsForCompare(props: ItemProperties | ItemPropertiesMinimized | undefined | null): Record<string, unknown> {
	if (!CommonIsObject(props)) return {};
	const result: Record<string, unknown> = {};
	for (const key of Object.keys(props)) {
		const value = (props as Record<string, unknown>)[key];
		if (value !== undefined) {
			// Sort & deduplicate Effect arrays so harmless reordering by BCX/BC+ never triggers a restore loop
			if (key === "Effect" && Array.isArray(value)) {
				result[key] = [...new Set(value)].sort();
			} else if (key === "TypeRecord" && CommonIsObject(value)) {
				const normalizedTypeRecord: Record<string, unknown> = {};
				for (const typeKey of Object.keys(value)) {
					const typeVal = (value as Record<string, unknown>)[typeKey];
					if (typeVal !== undefined) {
						normalizedTypeRecord[typeKey] = typeVal;
					}
				}
				result[key] = normalizedTypeRecord;
			} else {
				result[key] = value;
			}
		}
	}
	return result;
}

function buildRestoredItem(groupName: AssetGroupItemName, savedItem: SavedItem): Item | null {
	const restoredItem = ServerBundledItemToAppearanceItem(Player.AssetFamily, {
		Name: savedItem.name,
		Color: cloneDeep(savedItem.color),
		Craft: savedItem.craft ? cloneDeep(savedItem.craft) : undefined,
		Property: savedItem.property ? cloneDeep(savedItem.property) : undefined,
		Group: groupName
	});
	if (!restoredItem || restoredItem.Asset?.Name !== savedItem.name) {
		return null;
	}
	restoredItem.Property ??= {};
	return restoredItem;
}

function copyRestoredProperties(targetItem: Item, restoredSource: Item): void {
	targetItem.Property ??= {};
	const sourceProps = restoredSource.Property ?? {};

	for (const key of Object.keys(sourceProps)) {
		const value = (sourceProps as Record<string, unknown>)[key];
		if (value !== undefined) {
			(targetItem.Property as Record<string, unknown>)[key] = cloneDeep(value);
		}
	}

	for (const p of DEVIOUS_PADLOCK_ITEM_PROPERTIES_TO_COMPARE) {
		if (!Object.prototype.hasOwnProperty.call(sourceProps, p) || (sourceProps as Record<string, unknown>)[p] === undefined) {
			delete (targetItem.Property as Record<string, unknown>)[p];
		}
	}
}

function padlockAssetIsReady(): boolean {
	if (typeof AssetAdd !== "function") return false;
	if (typeof AssetGroupGet !== "function") return false;
	if (typeof AssetGet !== "function") return false;
	if (!Array.isArray(AssetFemale3DCG)) return false;
	if (!AssetFemale3DCGExtended) return false;
	if (!AssetFemale3DCG.some((group) => {
		const groupRecord = group as AssetGroupDefinition & { Name?: string };
		return groupRecord.Group === "ItemMisc" || groupRecord.Name === "ItemMisc";
	})) return false;
	return AssetGroupGet("Female3DCG", "ItemMisc") != null;
}

function getAssetGroupDefinition(groupName: AssetGroupName): AssetGroupDefinition | undefined {
	if (!Array.isArray(AssetFemale3DCG)) return undefined;
	const groupDefinition = AssetFemale3DCG.find((group) => {
		const groupRecord = group as AssetGroupDefinition & { Name?: string };
		return groupRecord.Group === groupName || groupRecord.Name === groupName;
	});
	return groupDefinition as AssetGroupDefinition | undefined;
}

function registerPadlockAssetWithCompatibility(group: AssetGroup, groupDefinition?: AssetGroupDefinition): void {
	const assetAddCompat = AssetAdd as unknown as (...args: unknown[]) => void;
	const attempts: Array<() => void> = [
		() => assetAddCompat(group, deviousPadlock, AssetFemale3DCGExtended, groupDefinition),
		() => assetAddCompat(group, deviousPadlock, groupDefinition, AssetFemale3DCGExtended),
		() => assetAddCompat(group, deviousPadlock, AssetFemale3DCGExtended),
	];
	let lastError: unknown = undefined;

	for (const attempt of attempts) {
		try {
			attempt();
			return;
		} catch (error) {
			if (AssetGet("Female3DCG", "ItemMisc", deviousPadlock.Name)) {
				return;
			}
			lastError = error;
		}
	}

	if (lastError instanceof Error) {
		throw lastError;
	}
	throw new Error("Unable to register DeviousPadlock asset");
}

function createDeviousPadlock(): void {
	const itemMiscGroupDefinition = getAssetGroupDefinition("ItemMisc");
	const itemMiscGroup = AssetGroupGet("Female3DCG", "ItemMisc");
	if (!itemMiscGroup) {
		throw new Error("Unable to find ItemMisc asset group");
	}

	if (!AssetGet("Female3DCG", "ItemMisc", deviousPadlock.Name)) {
		registerPadlockAssetWithCompatibility(itemMiscGroup, itemMiscGroupDefinition);
	}
	InventoryAdd(Player, deviousPadlock.Name, "ItemMisc");
}

function getSavedItemData(item: Item): SavedItem {
	return cloneDeep({
		name: item.Asset.Name,
		color: item.Color,
		craft: item.Craft,
		property: ItemPropertiesCompress(item)
	});
}

export function registerDeviousPadlockInModStorage(group: AssetGroupItemName, ownerId: number): void {
	const currentItem = InventoryGet(Player, group);
	if (!currentItem) return;

	// Clear any stale synced configuration on this slot so a brand-new lock never inherits old settings
	unsyncItemGroups([group], false);

	currentItem.Property ??= {};
	currentItem.Property.IsDeviousLock = true;
	(currentItem.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;

	const lockDef: DeviousPadlockSettings = {
		item: getSavedItemData(currentItem),
		owner: ownerId,
		lockTag: HONEST_LOCK_MARKER,
		lockedAt: new Date().toISOString()
	};
	const lockedBy = currentItem?.Property?.LockedBy;
	if (lockedBy && lockedBy !== BasePadlock.EXCLUSIVE && Object.values(BasePadlock).includes(lockedBy as BasePadlock)) {
		lockDef.baseLock = lockedBy as BasePadlock;
		lockDef.minimumRole = basePadlockMinimumRole(lockDef.baseLock);
	}

	modStorage.deviousPadlock.itemGroups ??= {};
	modStorage.deviousPadlock.itemGroups[group] = lockDef;
	refreshProtectedItemsCache(Player);
}

function toPartialCraft(
	craft: CraftingItem | CraftingPartialItem | null | undefined
): CraftingPartialItem | undefined {
	if (!craft || typeof craft !== "object") return undefined;

	const partial = CommonPick(craft, [...CRAFTING_PARTIAL_KEYS]) as CraftingPartialItem;
	delete (partial as { Partial?: boolean }).Partial;

	partial.Name ??= "";
	partial.Description ??= "";
	partial.Effects ??= {};
	partial.Private ??= false;

	return partial;
}

function craftsEqual(
	a: CraftingItem | CraftingPartialItem | null | undefined,
	b: CraftingItem | CraftingPartialItem | null | undefined
): boolean {
	return isEqual(toPartialCraft(a), toPartialCraft(b));
}

export async function inspectDeviousPadlock(): Promise<void> {
	if (isOpeningInspectScreen) return;
	const target = CurrentCharacter;
	const focusGroup = target?.FocusGroup;
	if (!target || !focusGroup) return;

	if (isRemoteControlTargetCharacter(target)) {
		toastsManager.error({
			title: "Remote Control",
			message: "Close Remote Control (Back) to save locks — padlock inspection is only available in the same room.",
			duration: 4500
		});
		return;
	}

	const groupName = focusGroup.Name as AssetGroupItemName;
	isOpeningInspectScreen = true;
	try {
		let settings = getPadlockSettings(target, groupName);
		if (!settings && !target.IsPlayer() && target.DOGS) {
			const item = InventoryGet(target, groupName);
			if (
				item &&
				isDeviousLock(item, target) &&
				item.Property?.LockMemberNumber === Player.MemberNumber
			) {
				messagesManager.sendPacket("putDeviousPadlock", {
					groupName,
					targetMemberNumber: target.MemberNumber
				}, target.MemberNumber);
			}
			settings = await waitForPadlockSettings(target, groupName, 1500);
		}

		if (!settings) {
			logger.warn(`DeviousPadlock settings missing for ${target.MemberNumber} on ${groupName}`);
			const text = document.createElement("p");
			text.style.margin = "0";
			text.textContent = "DOGS: Could not load padlock data. Please make sure both players are using the updated DOGS version and have Devious Padlocks enabled.";
			messagesManager.sendLocal(text);
			DialogLeave();
			return;
		}

		syncRemoteDeviousLockFlags(target);
		const screen = ["Character", "InspectDeviousPadlock"] as unknown as ScreenSpecifier;
		await CommonSetScreen(...screen);
		DialogLeave();
	} finally {
		isOpeningInspectScreen = false;
	}
}

function isFriend(a: Character, b: Character) {
	return a.IsPlayer() && a.HasOnFriendlist(b) || b.IsPlayer() && b.HasOnFriendlist(a);
}

function isInFamilyOfCharacter(a: Character, b: Character) {
	return a.IsInFamilyOfMemberNumber(b.MemberNumber ?? -1);
}

function isLoverPair(a: Character, b: Character): boolean {
	return a.IsLoverOfCharacter(b) || b.IsLoverOfCharacter(a);
}

/**
 * Resolves the actual appearance slot group for a padlock or locked item.
 * When BC checks whether a padlock item itself (which lives in ItemMisc) can be unlocked,
 * the worn locked item sits on target.FocusGroup.Name.
 */
function resolvePadlockGroupName(
	target: Character | null | undefined,
	item: Item | null | undefined
): AssetGroupItemName | undefined {
	const rawGroup = item?.Asset?.Group?.Name as AssetGroupItemName | undefined;
	if (!rawGroup) return undefined;
	if (rawGroup === "ItemMisc" && item?.Asset?.IsLock) {
		const focusGroup = target?.FocusGroup?.Name as AssetGroupItemName | undefined;
		if (focusGroup) {
			return focusGroup;
		}
	}
	return rawGroup;
}

/**
 * Returns true when `item` is a DOGS Devious Padlock or an item currently locked by one,
 * including when BC passes the padlock item itself (Group: ItemMisc) during unlock checks.
 */
function isDeviousPadlockOrLockedItem(
	item: Item | null | undefined,
	target: Character | null | undefined
): boolean {
	if (!item || !target) return false;
	if (isDeviousLock(item, target)) return true;
	if (item.Asset?.IsLock) {
		const focusGroup = target.FocusGroup?.Name as AssetGroupItemName | undefined;
		if (focusGroup) {
			const focusItem = InventoryGet(target, focusGroup);
			if (focusItem && isDeviousLock(focusItem, target)) {
				return true;
			}
			if (getPadlockSettings(target, focusGroup) !== null) {
				return true;
			}
		}
	}
	return false;
}

// Collects all valid lover member numbers from both GetLoversNumbers() and Lovership
function getLoverMemberNumbers(character: Character): number[] {
	const numbers = new Set<number>();
	const charWithHelper = character as Character & { GetLoversNumbers?: () => number[] };
	if (typeof charWithHelper.GetLoversNumbers === "function") {
		try {
			for (const num of charWithHelper.GetLoversNumbers()) {
				const parsed = typeof num === "number" ? num : Number(num);
				if (Number.isInteger(parsed)) {
					numbers.add(parsed);
				}
			}
		} catch {
			// Ignore if GetLoversNumbers is unavailable on partial character objects
		}
	}
	for (const lover of character.Lovership ?? []) {
		const parsed = typeof lover?.MemberNumber === "number" ? lover.MemberNumber : Number(lover?.MemberNumber);
		if (Number.isInteger(parsed)) {
			numbers.add(parsed);
		}
	}
	return [...numbers];
}

function isValidBaseLockForOwner(wearer: Character, ownerId: number, baseLock: BasePadlock): boolean {
	if (baseLock === BasePadlock.EXCLUSIVE) return true;
	if (baseLock === BasePadlock.LOVERS) {
		return getLoverMemberNumbers(wearer).length > 0;
	}
	if (baseLock === BasePadlock.OWNER) {
		return wearer.Ownership != null && typeof wearer.Ownership.MemberNumber === "number";
	}
	return false;
}

function getEffectiveLockMemberNumber(wearer: Character, ownerId: number, baseLock: BasePadlock): number {
	if (baseLock === BasePadlock.LOVERS) {
		const loverNumbers = getLoverMemberNumbers(wearer);
		if (loverNumbers.includes(ownerId)) {
			return ownerId;
		}
		if (loverNumbers.length > 0) {
			return loverNumbers[0];
		}
	}
	if (baseLock === BasePadlock.OWNER) {
		if (typeof wearer.Ownership?.MemberNumber === "number") {
			return wearer.Ownership.MemberNumber;
		}
	}
	return ownerId;
}

function resolveSafeBaseLock(wearer: Character, ownerId: number, baseLock?: BasePadlock): BasePadlock {
	const candidate = baseLock ?? BasePadlock.EXCLUSIVE;
	if (isValidBaseLockForOwner(wearer, ownerId, candidate)) {
		return candidate;
	}
	return BasePadlock.EXCLUSIVE;
}

function ensureValidatedDeviousLock(
	item: Item,
	groupName: AssetGroupItemName,
	owner: number,
	requestedBaseLock?: BasePadlock
): BasePadlock {
	const preserveHonestMarker = modStorage.deviousPadlock.itemGroups?.[groupName]?.lockTag === HONEST_LOCK_MARKER;
	let safeBaseLock = resolveSafeBaseLock(Player, owner, requestedBaseLock);
	const effectiveLockMemberNumber = getEffectiveLockMemberNumber(Player, owner, safeBaseLock);
	item.Property ??= {};
	item.Property.IsDeviousLock = true;
	if (preserveHonestMarker) {
		(item.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
	}
	item.Property.LockedBy = safeBaseLock;
	item.Property.LockMemberNumber = effectiveLockMemberNumber;
	item.Property.Effect ??= [];
	if (!item.Property.Effect.includes("Lock")) {
		item.Property.Effect.push("Lock");
	}
	item.Property.Effect = [...new Set(item.Property.Effect)];

	ValidationSanitizeLock(Player, item);

	if (item.Property.LockedBy !== safeBaseLock) {
		logger.warn(`BaseLock ${safeBaseLock} was rejected by ValidationSanitizeLock on ${groupName}, falling back to ExclusivePadlock`);
		safeBaseLock = BasePadlock.EXCLUSIVE;
		if (modStorage.deviousPadlock.itemGroups?.[groupName]) {
			modStorage.deviousPadlock.itemGroups[groupName]!.baseLock = safeBaseLock;
		}
		unsyncItemGroups([groupName], false);
		item.Property.IsDeviousLock = true;
		if (preserveHonestMarker) {
			(item.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
		}
		item.Property.LockedBy = safeBaseLock;
		item.Property.LockMemberNumber = owner;
		item.Property.Effect ??= [];
		if (!item.Property.Effect.includes("Lock")) {
			item.Property.Effect.push("Lock");
		}
		item.Property.Effect = [...new Set(item.Property.Effect)];
		ValidationSanitizeLock(Player, item);
	} else {
		item.Property.IsDeviousLock = true;
		if (preserveHonestMarker) {
			(item.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
		}
	}

	return safeBaseLock;
}

export function canUseBasePadlock(target1: Character, target2: Character, padlockOwner: number, baseLock: BasePadlock): boolean {
	const isWearerOwner = target2.IsOwnedByCharacter(target1);
	if (target1.MemberNumber !== padlockOwner && !isWearerOwner) return false;

	if (baseLock === BasePadlock.EXCLUSIVE) return true;
	if (baseLock === BasePadlock.LOVERS) {
		if (isWearerOwner) return true;
		const hasLovers = getLoverMemberNumbers(target2).length > 0 || (target2.Lovership?.length ?? 0) > 0;
		return (
			(target1.MemberNumber === target2.MemberNumber && hasLovers) ||
			isLoverPair(target1, target2)
		);
	}
	if (baseLock === BasePadlock.OWNER) {
		return (
			(target1.MemberNumber === target2.MemberNumber && target2.Ownership != null) ||
			isWearerOwner
		);
	}
	return false;
}

export function basePadlockMinimumRole(baseLock: BasePadlock, currentMinimumRole?: KeyHolderMinimumRole): KeyHolderMinimumRole {
	if (baseLock === BasePadlock.LOVERS) {
		if (currentMinimumRole === KeyHolderMinimumRole.OWNER) return currentMinimumRole;
		return KeyHolderMinimumRole.LOVER;
	}
	if (baseLock === BasePadlock.OWNER) return KeyHolderMinimumRole.OWNER;
	return currentMinimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
}

export function canPutDeviousPadlock(groupName: AssetGroupItemName, target1: Character, target2: Character): boolean {
	let storage: ModStorage;
	if (target2.IsPlayer()) storage = modStorage;
	else {
		if (!target2.DOGS) return false;
		storage = target2.DOGS;
	}
	if (!storage?.deviousPadlock?.state) return false;
	const minimumRole = storage?.deviousPadlock?.putMinimumRole ?? PutPadlockMinimumRole.PUBLIC;
	if (target1.MemberNumber === target2.MemberNumber) return true;
	if (minimumRole === PutPadlockMinimumRole.PUBLIC) return true;
	if (minimumRole === PutPadlockMinimumRole.FRIEND) return (
		isFriend(target1, target2) ||
		target2.HasOnWhitelist(target1) ||
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === PutPadlockMinimumRole.WHITELIST) return (
		target2.HasOnWhitelist(target1) ||
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === PutPadlockMinimumRole.LOVER) return (
		isLoverPair(target1, target2) || target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === PutPadlockMinimumRole.OWNER) return target2.IsOwnedByCharacter(target1);
	return false;
}

export function hasKeyToPadlock(groupName: AssetGroupItemName, target1: Character, target2: Character): boolean {
	if (!target1.CanInteract()) return false;
	if (!target2.IsPlayer() && !target2.DOGS) return false;
	const settings = getPadlockSettings(target2, groupName);
	if (!settings) return false;
	const owner = settings.owner;
	const minimumRole = settings.minimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
	const memberNumbers = settings.memberNumbers ?? [];
	if (target1.MemberNumber === owner || target1.MemberNumber !== undefined && memberNumbers.includes(target1.MemberNumber)) return true;
	if (minimumRole === KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER) return target1.MemberNumber !== target2.MemberNumber;
	if (minimumRole === KeyHolderMinimumRole.FRIEND) return (
		isFriend(target1, target2) ||
		target2.HasOnWhitelist(target1) ||
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.WHITELIST) return (
		target2.HasOnWhitelist(target1) ||
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.FAMILY) return (
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.LOVER) return isLoverPair(target1, target2) || target2.IsOwnedByCharacter(target1);
	if (minimumRole === KeyHolderMinimumRole.OWNER) return target2.IsOwnedByCharacter(target1);
	return true;
}

/**
 * Checks whether target1 is allowed to UNLOCK/REMOVE the padlock (and edit padlock unlock rules).
 * On OwnerPadlock & LoversPadlock, Member Numbers grant item-editing access ONLY (not lock removal).
 */
export function canUnlockPadlock(groupName: AssetGroupItemName, target1: Character, target2: Character): boolean {
	if (!target1.CanInteract()) return false;
	if (!target2.IsPlayer() && !target2.DOGS) return false;
	const settings = getPadlockSettings(target2, groupName);
	if (!settings) return false;
	const baseLock = settings.baseLock ?? BasePadlock.EXCLUSIVE;
	const owner = settings.owner;
	const minimumRole = settings.minimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
	const memberNumbers = settings.memberNumbers ?? [];

	if (target1.MemberNumber === owner) return true;
	if (
		baseLock === BasePadlock.EXCLUSIVE &&
		target1.MemberNumber !== undefined &&
		memberNumbers.includes(target1.MemberNumber)
	) {
		return true;
	}
	if (minimumRole === KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER) return target1.MemberNumber !== target2.MemberNumber;
	if (minimumRole === KeyHolderMinimumRole.FRIEND) return (
		isFriend(target1, target2) ||
		target2.HasOnWhitelist(target1) ||
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.WHITELIST) return (
		target2.HasOnWhitelist(target1) ||
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.FAMILY) return (
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.LOVER) return isLoverPair(target1, target2) || target2.IsOwnedByCharacter(target1);
	if (minimumRole === KeyHolderMinimumRole.OWNER) return target2.IsOwnedByCharacter(target1);
	return false;
}

/**
 * Returns true when Multi-Step Unlock (2FA) is actively enforced on the given padlock
 * (both enabled AND a password/PIN combination is actually configured).
 */
export function isMultiStepUnlockActive(
	settings: Pick<DeviousPadlockSettings, "multiStepUnlock" | "combination"> | null | undefined
): boolean {
	return Boolean(settings?.multiStepUnlock && typeof settings.combination?.hash === "string");
}

/**
 * Sanitizes and clamps optional Password/PIN hints to keep ExtensionSettings compact.
 */
export function sanitizeCombinationHint(value: unknown): string {
	if (typeof value !== "string") return "";
	return value.replace(/\r\n/g, "\n").trim().slice(0, MAX_COMBINATION_HINT_LENGTH);
}

/**
 * Returns true if the local player is currently blind (full blindness or normal/heavy blindfold,
 * while light tints like sunglasses at blind level 1 still allow reading hints).
 */
export function isPlayerCurrentlyBlind(): boolean {
	try {
		if (typeof Player?.IsBlind === "function" && Player.IsBlind()) {
			return true;
		}
		if (typeof Player?.GetBlindLevel === "function" && Player.GetBlindLevel() >= 2) {
			return true;
		}
	} catch {
		// Ignore if blindness helpers are unavailable
	}
	return false;
}

/**
 * Checks whether target1 may directly unlock the padlock without entering a combination.
 * When Multi-Step Unlock (2FA) is active, only the lock creator (owner) may unlock directly;
 * all other authorized keyholders must also enter the password/PIN in the Inspect screen.
 */
export function canDirectUnlockPadlock(
	groupName: AssetGroupItemName,
	target1: Character,
	target2: Character
): boolean {
	if (!canUnlockPadlock(groupName, target1, target2)) return false;
	const settings = getPadlockSettings(target2, groupName);
	if (!settings) return false;
	if (isMultiStepUnlockActive(settings) && target1.MemberNumber !== settings.owner) {
		return false;
	}
	return true;
}

/**
 * Checks padlock item-editing permission by MemberNumber even when the remote actor
 * (e.g. via /connect Remote Control) is not currently in the same chat room.
 */
export function hasKeyToPadlockByMemberNumber(
	groupName: AssetGroupItemName,
	actorMemberNumber: number,
	target: Character = Player
): boolean {
	if (!Number.isInteger(actorMemberNumber)) return false;
	const roomActor = actorMemberNumber === Player.MemberNumber ? Player : getPlayer(actorMemberNumber);
	if (roomActor) {
		return hasKeyToPadlock(groupName, roomActor, target);
	}
	if (!target.IsPlayer()) return false;
	const settings = getPadlockSettings(Player, groupName);
	if (!settings) return false;

	const owner = settings.owner;
	const minimumRole = settings.minimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
	const memberNumbers = settings.memberNumbers ?? [];

	if (actorMemberNumber === owner || memberNumbers.includes(actorMemberNumber)) return true;
	if (minimumRole === KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER) return actorMemberNumber !== Player.MemberNumber;

	const isOwner = Player.IsOwnedByMemberNumber(actorMemberNumber);
	const isLover = Player.IsLoverOfMemberNumber(actorMemberNumber);
	const isFamily = Player.IsInFamilyOfMemberNumber(actorMemberNumber);
	const isWhitelisted = Player.WhiteList.includes(actorMemberNumber);
	const isOnFriendList = Player.FriendList.includes(actorMemberNumber);

	if (minimumRole === KeyHolderMinimumRole.FRIEND) return isOnFriendList || isWhitelisted || isFamily || isLover || isOwner;
	if (minimumRole === KeyHolderMinimumRole.WHITELIST) return isWhitelisted || isFamily || isLover || isOwner;
	if (minimumRole === KeyHolderMinimumRole.FAMILY) return isFamily || isLover || isOwner;
	if (minimumRole === KeyHolderMinimumRole.LOVER) return isLover || isOwner;
	if (minimumRole === KeyHolderMinimumRole.OWNER) return isOwner;
	return false;
}

/**
 * Checks padlock unlock permission by MemberNumber even when the remote actor
 * (e.g. via /connect Remote Control) is not currently in the same chat room.
 */
export function canUnlockPadlockByMemberNumber(
	groupName: AssetGroupItemName,
	actorMemberNumber: number,
	target: Character = Player
): boolean {
	if (!Number.isInteger(actorMemberNumber)) return false;
	const roomActor = actorMemberNumber === Player.MemberNumber ? Player : getPlayer(actorMemberNumber);
	if (roomActor) {
		return canUnlockPadlock(groupName, roomActor, target);
	}
	if (!target.IsPlayer()) return false;
	const settings = getPadlockSettings(Player, groupName);
	if (!settings) return false;

	const baseLock = settings.baseLock ?? BasePadlock.EXCLUSIVE;
	const owner = settings.owner;
	const minimumRole = settings.minimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
	const memberNumbers = settings.memberNumbers ?? [];

	if (actorMemberNumber === owner) return true;
	if (baseLock === BasePadlock.EXCLUSIVE && memberNumbers.includes(actorMemberNumber)) return true;
	if (minimumRole === KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER) return actorMemberNumber !== Player.MemberNumber;

	const isOwner = Player.IsOwnedByMemberNumber(actorMemberNumber);
	const isLover = Player.IsLoverOfMemberNumber(actorMemberNumber);
	const isFamily = Player.IsInFamilyOfMemberNumber(actorMemberNumber);
	const isWhitelisted = Player.WhiteList.includes(actorMemberNumber);
	const isOnFriendList = Player.FriendList.includes(actorMemberNumber);

	if (minimumRole === KeyHolderMinimumRole.FRIEND) return isOnFriendList || isWhitelisted || isFamily || isLover || isOwner;
	if (minimumRole === KeyHolderMinimumRole.WHITELIST) return isWhitelisted || isFamily || isLover || isOwner;
	if (minimumRole === KeyHolderMinimumRole.FAMILY) return isFamily || isLover || isOwner;
	if (minimumRole === KeyHolderMinimumRole.LOVER) return isLover || isOwner;
	if (minimumRole === KeyHolderMinimumRole.OWNER) return isOwner;
	return false;
}

/**
 * Checks direct unlock permission by MemberNumber (respecting Multi-Step Unlock 2FA for non-creators).
 */
export function canDirectUnlockPadlockByMemberNumber(
	groupName: AssetGroupItemName,
	actorMemberNumber: number,
	target: Character = Player
): boolean {
	if (!canUnlockPadlockByMemberNumber(groupName, actorMemberNumber, target)) return false;
	const settings = getPadlockSettings(target, groupName);
	if (!settings) return false;
	if (isMultiStepUnlockActive(settings) && actorMemberNumber !== settings.owner) {
		return false;
	}
	return true;
}

function canPutDeviousPadlockByMemberNumber(
	groupName: AssetGroupItemName,
	actorMemberNumber: number,
	target: Character = Player
): boolean {
	if (!Number.isInteger(actorMemberNumber)) return false;
	const roomActor = actorMemberNumber === Player.MemberNumber ? Player : getPlayer(actorMemberNumber);
	if (roomActor) {
		return canPutDeviousPadlock(groupName, roomActor, target);
	}
	if (!target.IsPlayer() || !modStorage?.deviousPadlock?.state) return false;
	const minimumRole = modStorage.deviousPadlock.putMinimumRole ?? PutPadlockMinimumRole.PUBLIC;
	if (actorMemberNumber === Player.MemberNumber) return true;
	if (minimumRole === PutPadlockMinimumRole.PUBLIC) return true;

	const isOwner = Player.IsOwnedByMemberNumber(actorMemberNumber);
	const isLover = Player.IsLoverOfMemberNumber(actorMemberNumber);
	const isFamily = Player.IsInFamilyOfMemberNumber(actorMemberNumber);
	const isWhitelisted = Player.WhiteList.includes(actorMemberNumber);
	const isOnFriendList = Player.FriendList.includes(actorMemberNumber);

	if (minimumRole === PutPadlockMinimumRole.FRIEND) return isOnFriendList || isWhitelisted || isFamily || isLover || isOwner;
	if (minimumRole === PutPadlockMinimumRole.WHITELIST) return isWhitelisted || isFamily || isLover || isOwner;
	if (minimumRole === PutPadlockMinimumRole.LOVER) return isLover || isOwner;
	if (minimumRole === PutPadlockMinimumRole.OWNER) return isOwner;
	return false;
}

export function canSetKeyHolderMinimumRole(target1: Character, target2: Character, minimumRole: KeyHolderMinimumRole): boolean {
	if (target1.MemberNumber === target2.MemberNumber) return true;
	if (minimumRole === KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER) return true;
	if (minimumRole === KeyHolderMinimumRole.FRIEND) return (
		isFriend(target1, target2) ||
		target2.HasOnWhitelist(target1) ||
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.WHITELIST) return (
		target2.HasOnWhitelist(target1) ||
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.FAMILY) return (
		isInFamilyOfCharacter(target1, target2) || isLoverPair(target1, target2) ||
		target2.IsOwnedByCharacter(target1)
	);
	if (minimumRole === KeyHolderMinimumRole.LOVER) return isLoverPair(target1, target2) || target2.IsOwnedByCharacter(target1);
	if (minimumRole === KeyHolderMinimumRole.OWNER) return target2.IsOwnedByCharacter(target1);
	return false;
}

export function getPadlockSettings(target: Character, groupName: AssetGroupItemName): DeviousPadlockSettings | null {
	if (target.IsPlayer()) {
		modStorage.deviousPadlock.itemGroups ??= {};
		const entry = modStorage.deviousPadlock.itemGroups[groupName];
		if (!entry) return null;
		if (isItemGroupSynced(target, groupName)) {
			return {
				...getSyncConfigOfItemGroup(target, groupName),
				item: entry.item,
				owner: entry.owner,
				lockTag: entry.lockTag,
				lockedAt: entry.lockedAt
			};
		}
		return entry;
	}
	const remoteEntry = target.DOGS?.deviousPadlock?.itemGroups?.[groupName];
	if (!remoteEntry) return null;
	if (isItemGroupSynced(target, groupName)) {
		return {
			...getSyncConfigOfItemGroup(target, groupName),
			item: remoteEntry.item,
			owner: remoteEntry.owner,
			lockTag: remoteEntry.lockTag,
			lockedAt: remoteEntry.lockedAt
		};
	}
	return remoteEntry;
}

export function getPadlocksAmount(target: Character) {
	return target.Appearance.reduce((count, item) => {
		if (isDeviousLock(item, target)) return count + 1;
		return count;
	}, 0);
}

export async function validatePadlockSettingsUpdate(from: Character, settings: DeviousPadlockUpdateData, padlockGroupName: AssetGroupItemName): Promise<{
	valid: true
	data: DeviousPadlockUpdateData
} | {
	valid: false
}> {
	const currentPadlockSettings = getPadlockSettings(Player, padlockGroupName);
	if (!modStorage.deviousPadlock?.itemGroups?.[padlockGroupName] || !currentPadlockSettings) return { valid: false };

	const hasDirectAccess = canDirectUnlockPadlock(padlockGroupName, from, Player);
	if (!hasDirectAccess) {
		const hasValidCombination =
			typeof currentPadlockSettings.combination?.hash === "string" &&
			typeof settings.combinationToUnlock === "string" &&
			(await hashCombination(settings.combinationToUnlock)) === currentPadlockSettings.combination.hash;

		if (isMultiStepUnlockActive(currentPadlockSettings)) {
			// Multi-Step Unlock (2FA): non-creator keyholders need BOTH unlock permission AND the valid code
			if (!canUnlockPadlock(padlockGroupName, from, Player) || !hasValidCombination) {
				return { valid: false };
			}
		} else if (!hasValidCombination) {
			return { valid: false };
		}
	}

	const data: DeviousPadlockUpdateData = {};
	if (settings.combinationToLock !== undefined) {
		const trimmedVal = settings.combinationToLock.value.trim();
		if (
			trimmedVal === "" ||
			(
				settings.combinationToLock.type === "PIN-Code" &&
				settings.combinationToLock.value.length === 6 &&
				/^\d{6}$/.test(settings.combinationToLock.value)
			) ||
			(
				settings.combinationToLock.type === "password" &&
				trimmedVal !== "" &&
				settings.combinationToLock.value.length <= 25
			)
		) {
			data.combinationToLock = settings.combinationToLock;
		}
	}
	if (settings.combinationHint !== undefined) {
		data.combinationHint = sanitizeCombinationHint(settings.combinationHint);
	}
	if (settings.multiStepUnlock !== undefined) {
		data.multiStepUnlock = Boolean(settings.multiStepUnlock);
	}
	if (settings.minimumRole !== undefined && canSetKeyHolderMinimumRole(from, Player, settings.minimumRole)) {
		data.minimumRole = settings.minimumRole;
	}
	if (settings.unlockTime !== undefined) {
		data.unlockTime = settings.unlockTime.trim();
	}
	if (settings.removeItemOnTimerExpire !== undefined) {
		data.removeItemOnTimerExpire = Boolean(settings.removeItemOnTimerExpire);
	}
	const padlockOwner = modStorage.deviousPadlock.itemGroups[padlockGroupName].owner;
	if (
		settings.baseLock !== undefined &&
		canUseBasePadlock(from, Player, padlockOwner, settings.baseLock) &&
		isValidBaseLockForOwner(Player, padlockOwner, settings.baseLock)
	) {
		if (
			!(settings.baseLock === BasePadlock.LOVERS && Player.IsOwnedByCharacter(from) && LogQuery("BlockLoverLockOwner", "LoverRule")) &&
			!(Player.MemberNumber === from.MemberNumber && (
				(settings.baseLock === BasePadlock.OWNER && LogQuery("BlockOwnerLockSelf", "OwnerRule")) ||
				(settings.baseLock === BasePadlock.LOVERS && LogQuery("BlockLoverLockSelf", "LoverRule"))
			))
		) data.baseLock = settings.baseLock;
	}
	if (settings.note !== undefined) {
		data.note = settings.note;
	}
	if (settings.preventCheatCommands !== undefined) {
		data.preventCheatCommands = settings.preventCheatCommands;
	}
	if (settings.preventCheatButtons !== undefined) {
		data.preventCheatButtons = settings.preventCheatButtons;
	}
	const baseLock = data.baseLock ?? currentPadlockSettings.baseLock ?? BasePadlock.EXCLUSIVE;
	if (data.baseLock !== undefined || data.minimumRole !== undefined) {
		data.minimumRole = basePadlockMinimumRole(baseLock, data.minimumRole ?? currentPadlockSettings.minimumRole);
	}
	// Member Numbers are allowed on ALL Base Locks, but only the lock owner (or wearer's Owner on OwnerPadlock) may modify them.
	if (
		settings.memberNumbers !== undefined &&
		canManageMemberNumbers(from, Player, padlockOwner, baseLock)
	) {
		data.memberNumbers = sanitizeMemberNumbers(settings.memberNumbers);
	}
	return { valid: true, data };
}

async function buildValidatedSyncConfig(
	validated: DeviousPadlockUpdateData
): Promise<SyncablePadlockConfig> {
	const syncConfig: SyncablePadlockConfig = {};
	if (validated.baseLock !== undefined) syncConfig.baseLock = validated.baseLock;
	if (validated.minimumRole !== undefined) syncConfig.minimumRole = validated.minimumRole;
	if (validated.memberNumbers !== undefined) syncConfig.memberNumbers = sanitizeMemberNumbers(validated.memberNumbers);
	if (validated.note !== undefined) syncConfig.note = validated.note;
	if (validated.preventCheatCommands !== undefined) syncConfig.preventCheatCommands = validated.preventCheatCommands;
	if (validated.preventCheatButtons !== undefined) syncConfig.preventCheatButtons = validated.preventCheatButtons;
	if (validated.unlockTime !== undefined && validated.unlockTime !== "") {
		syncConfig.unlockTime = validated.unlockTime;
	}
	if (validated.removeItemOnTimerExpire) {
		syncConfig.removeItemOnTimerExpire = true;
	}
	if (validated.combinationToLock !== undefined && validated.combinationToLock.value.trim() !== "") {
		syncConfig.combination = {
			type: validated.combinationToLock.type,
			hash: await hashCombination(validated.combinationToLock.value)
		};
	}
	if (validated.combinationHint !== undefined && validated.combinationHint !== "") {
		syncConfig.combinationHint = validated.combinationHint;
	}
	if (validated.multiStepUnlock) {
		syncConfig.multiStepUnlock = true;
	}
	return syncConfig;
}

export async function changePadlockSettings(
	groupName: AssetGroupItemName,
	config: DeviousPadlockUpdateData
): Promise<void> {
	if (!modStorage.deviousPadlock.itemGroups?.[groupName]) return;
	if (config.unlockTime !== undefined) {
		if (config.unlockTime === "") {
			delete modStorage.deviousPadlock.itemGroups[groupName].unlockTime;
			if (config.removeItemOnTimerExpire === undefined) {
				delete modStorage.deviousPadlock.itemGroups[groupName].removeItemOnTimerExpire;
			}
		} else {
			modStorage.deviousPadlock.itemGroups[groupName].unlockTime = config.unlockTime;
		}
	}
	if (config.removeItemOnTimerExpire !== undefined) {
		if (config.removeItemOnTimerExpire) modStorage.deviousPadlock.itemGroups[groupName].removeItemOnTimerExpire = true;
		else delete modStorage.deviousPadlock.itemGroups[groupName].removeItemOnTimerExpire;
	}
	if (config.combinationToLock !== undefined) {
		if (config.combinationToLock.value.trim() === "") {
			delete modStorage.deviousPadlock.itemGroups[groupName].combination;
			if (config.multiStepUnlock === undefined) {
				delete modStorage.deviousPadlock.itemGroups[groupName].multiStepUnlock;
			}
		} else {
			modStorage.deviousPadlock.itemGroups[groupName].combination = {
				type: config.combinationToLock.type,
				hash: await hashCombination(config.combinationToLock.value)
			};
		}
	}
	if (config.combinationHint !== undefined) {
		const sanitizedHint = sanitizeCombinationHint(config.combinationHint);
		if (sanitizedHint === "") delete modStorage.deviousPadlock.itemGroups[groupName].combinationHint;
		else modStorage.deviousPadlock.itemGroups[groupName].combinationHint = sanitizedHint;
	}
	if (config.multiStepUnlock !== undefined) {
		if (config.multiStepUnlock) modStorage.deviousPadlock.itemGroups[groupName].multiStepUnlock = true;
		else delete modStorage.deviousPadlock.itemGroups[groupName].multiStepUnlock;
	}
	if (config.baseLock !== undefined) {
		const item = InventoryGet(Player, groupName);
		const safeBaseLock = resolveSafeBaseLock(Player, modStorage.deviousPadlock.itemGroups[groupName].owner, config.baseLock);
		modStorage.deviousPadlock.itemGroups[groupName].baseLock = safeBaseLock;
		if (item && item.Asset.Name === modStorage.deviousPadlock.itemGroups[groupName].item.name) {
			const previousLockedBy = item.Property?.LockedBy;
			const previousLockMemberNumber = item.Property?.LockMemberNumber;
			const appliedBaseLock = ensureValidatedDeviousLock(
				item,
				groupName,
				modStorage.deviousPadlock.itemGroups[groupName].owner,
				safeBaseLock
			);
			modStorage.deviousPadlock.itemGroups[groupName].baseLock = appliedBaseLock;
			modStorage.deviousPadlock.itemGroups[groupName].item = getSavedItemData(item);
			if (previousLockedBy !== item.Property?.LockedBy || previousLockMemberNumber !== item.Property?.LockMemberNumber) {
				runDogsInternalAction(() => ChatRoomCharacterUpdate(Player));
			}
		}
	}
	if (config.note !== undefined) {
		modStorage.deviousPadlock.itemGroups[groupName].note = config.note;
	}
	if (config.preventCheatCommands !== undefined) {
		modStorage.deviousPadlock.itemGroups[groupName].preventCheatCommands = config.preventCheatCommands;
	}
	if (config.preventCheatButtons !== undefined) {
		modStorage.deviousPadlock.itemGroups[groupName].preventCheatButtons = config.preventCheatButtons;
	}
	if (config.memberNumbers !== undefined) {
		modStorage.deviousPadlock.itemGroups[groupName].memberNumbers = sanitizeMemberNumbers(config.memberNumbers);
	}
	if (config.minimumRole !== undefined) {
		modStorage.deviousPadlock.itemGroups[groupName].minimumRole = config.minimumRole;
	}
	unsyncItemGroups([groupName], false);
	refreshProtectedItemsCache(Player);
	syncStorage();
}

/**
 * Applies an incoming DOGS Remote Control appearance bundle cleanly:
 * - Authorized keyholders (even from another room) can modify or unlock Devious Padlocks without false anti-cheat alerts.
 * - Unauthorized remote controllers still have protected Devious Padlock slots restored automatically.
 * - Newly placed Devious Padlocks from /connect are validated against put permissions and registered cleanly.
 */
export function applyRemoteControlAppearanceUpdate(
	senderNumber: number,
	bundle: Parameters<typeof ServerAppearanceLoadFromBundle>[2],
	newDeviousPadlockGroups: AssetGroupItemName[] = []
): void {
	runDogsInternalAction(() => {
		ServerAppearanceLoadFromBundle(
			Player,
			Player.AssetFamily,
			bundle,
			senderNumber
		);
		const roomSender = getPlayer(senderNumber) ?? null;
		checkDeviousPadlocks(roomSender, false, senderNumber);

		let registeredNewLocks = false;
		if (
			modStorage.deviousPadlock?.state &&
			!deviousPadlockTriggerCooldown.state &&
			Array.isArray(newDeviousPadlockGroups) &&
			newDeviousPadlockGroups.length > 0
		) {
			const uniqueNewGroups = [...new Set(newDeviousPadlockGroups)];
			for (const groupName of uniqueNewGroups) {
				const group = AssetGroupGet("Female3DCG", groupName);
				if (!group || !group.IsItem()) continue;
				if (modStorage.deviousPadlock?.itemGroups?.[groupName]) continue;
				if (!canPutDeviousPadlockByMemberNumber(groupName, senderNumber, Player)) continue;

				const item = InventoryGet(Player, groupName);
				const lockedBy = item?.Property?.LockedBy;
				const isBaseLock = !!lockedBy && Object.values(BasePadlock).includes(lockedBy as BasePadlock);
				if (!item || !isBaseLock) continue;

				item.Property ??= {};
				item.Property.IsDeviousLock = true;
				(item.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
				item.Property.LockMemberNumber = senderNumber;
				registerDeviousPadlockInModStorage(groupName, senderNumber);
				registeredNewLocks = true;
			}
		}

		if (registeredNewLocks) {
			CharacterRefresh(Player, false);
			syncStorage();
		}

		refreshProtectedItemsCache(Player);
		suppressSelfSyncUntil = Date.now() + 2500;
		if (ServerPlayerIsInChatRoom()) {
			ChatRoomCharacterUpdate(Player);
		} else if (typeof ServerPlayerAppearanceSync === "function") {
			ServerPlayerAppearanceSync();
		}
	});
}

function onAppearanceChange(source: Character | null, target: Character): void {
	if (!target.IsPlayer()) return;
	if (source?.IsPlayer() && Date.now() < suppressSelfSyncUntil) return;
	checkDeviousPadlocks(source, false);
}

function checkDeviousPadlocks(
	sourceCharacter: Character | null,
	forceRestore = false,
	sourceMemberNumber?: number
): void {
	if (!modStorage.deviousPadlock?.state) return;
	if (isCheckingDeviousPadlocks) return;
	isCheckingDeviousPadlocks = true;

	try {
		for (const groupName of [...pendingRemoteDeviousPadlocks.keys()]) {
			tryRegisterPendingRemotePadlock(groupName);
		}

		let appearanceChanged = false;
		let didRestoreAnySlot = false;
		let sync = false;
		const restoredGroups: AssetGroupItemName[] = [];

		if (modStorage.deviousPadlock.itemGroups) {
			const padlocksChangedItemNames: string[] = [];
			const revertedTamperedItemNames: string[] = [];

			for (const group in modStorage.deviousPadlock.itemGroups ?? {}) {
				const groupName = group as AssetGroupItemName;
				const currentItem = InventoryGet(Player, groupName);
				const padlockSettings = getPadlockSettings(Player, groupName);
				if (!padlockSettings) continue;

				const savedItem = padlockSettings.item;
				const owner = padlockSettings.owner;

				// Safety net for Trial -> Full Ownership collar swap: if BC replaced the old collar with
				// the official SlaveCollar during/after full collaring, release the old ItemNeck lock cleanly.
				if (
					groupName === "ItemNeck" &&
					Player.Ownership?.Stage === 1 &&
					savedItem.name !== "SlaveCollar" &&
					currentItem?.Asset?.Name === "SlaveCollar" &&
					(forceRestore || ownershipCeremonyDepth > 0 || lastKnownOwnershipStage !== 1)
				) {
					lastKnownOwnershipStage = 1;
					releasePreviousCollarForFullOwnership(!forceRestore);
					continue;
				}

				// Safety net if ownership ended live in-room: do not fight BC over OwnerPadlocks or SlaveCollar
				if (
					Player.IsOwned() === false &&
					(
						padlockSettings.baseLock === BasePadlock.OWNER ||
						(groupName === "ItemNeck" && savedItem.name === "SlaveCollar")
					)
				) {
					delete modStorage.deviousPadlock.itemGroups[groupName];
					unsyncItemGroups([groupName], false);
					missingProtectedLockSince.delete(groupName);
					if (currentItem?.Property?.LockedBy === BasePadlock.OWNER || currentItem?.Property?.IsDeviousLock === true) {
						if (currentItem.Property) {
							delete currentItem.Property.IsDeviousLock;
							delete (currentItem.Property as Record<string, unknown>).HonestLock;
						}
						runDogsInternalAction(() => InventoryUnlock(Player, groupName));
						appearanceChanged = true;
					}
					sync = true;
					continue;
				}

				let basePadlock = resolveSafeBaseLock(Player, owner, padlockSettings.baseLock);
				if (padlockSettings.baseLock && basePadlock !== padlockSettings.baseLock) {
					modStorage.deviousPadlock.itemGroups[groupName]!.baseLock = basePadlock;
					unsyncItemGroups([groupName], false);
					sync = true;
				}

				const nameSame = currentItem?.Asset?.Name === savedItem.name;

				if (nameSame && currentItem && currentItem.Property?.LockedBy === basePadlock) {
					currentItem.Property ??= {};
					if (currentItem.Property.IsDeviousLock !== true) {
						currentItem.Property.IsDeviousLock = true;
					}
					if (padlockSettings.lockTag === HONEST_LOCK_MARKER) {
						(currentItem.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
					}
				}

				const propertyMinimized = currentItem !== null ? ItemPropertiesCompress(currentItem) : {};
				const padlockSame = nameSame && isDeviousLock(currentItem) && currentItem?.Property?.LockedBy === basePadlock;
				const getValidProperties = (properties: ItemPropertiesMinimized | undefined) => {
					if (!CommonIsObject(properties)) return properties;
					const validProperties: ItemPropertiesMinimized = {};
					DEVIOUS_PADLOCK_ITEM_PROPERTIES_TO_COMPARE.forEach((p) => {
						if (Object.hasOwn(properties, p)) (validProperties as Record<string, unknown>)[p] = properties[p];
					});
					return validProperties;
				};

				const colorSame = colorsEqual(currentItem?.Color, savedItem.color);
				const craftSame = craftsEqual(currentItem?.Craft, savedItem.craft);
				const currentValidProps = getValidProperties(propertyMinimized);
				const savedValidProps = getValidProperties(savedItem.property);
				const propsSame = isEqual(
					normalizePropsForCompare(currentValidProps),
					normalizePropsForCompare(savedValidProps)
				);

				if (
					!nameSame ||
					!colorSame ||
					!craftSame ||
					!propsSame ||
					!padlockSame
				) {
					const actorCanEdit =
						sourceCharacter !== null
							? hasKeyToPadlock(groupName, sourceCharacter, Player)
							: (typeof sourceMemberNumber === "number" && hasKeyToPadlockByMemberNumber(groupName, sourceMemberNumber, Player));
					const actorCanUnlock =
						sourceCharacter !== null
							? canDirectUnlockPadlock(groupName, sourceCharacter, Player)
							: (typeof sourceMemberNumber === "number" && canDirectUnlockPadlockByMemberNumber(groupName, sourceMemberNumber, Player));
					const allowKeyholderChange = !padlockSame
						? (actorCanUnlock && !forceRestore)
						: actorCanEdit;

					if (allowKeyholderChange) {
						if (!padlockSame) {
							delete modStorage.deviousPadlock.itemGroups[groupName];
							unsyncItemGroups([groupName], false);
						} else {
							modStorage.deviousPadlock.itemGroups[groupName]!.item = getSavedItemData(currentItem!);
						}
						sync = true;
					} else if (!deviousPadlockTriggerCooldown.state) {
						const savedAsset = AssetGet(Player.AssetFamily, groupName, savedItem.name);
						if (!savedAsset) {
							logger.warn("Invalid asset: " + savedItem.name);
							continue;
						}

						let newItem: Item | null = null;
						const restoredTemplate = buildRestoredItem(groupName, savedItem);

						if (restoredTemplate) {
							basePadlock = ensureValidatedDeviousLock(restoredTemplate, groupName, owner, basePadlock);
							ValidationSanitizeProperties(Player, restoredTemplate);
							basePadlock = ensureValidatedDeviousLock(restoredTemplate, groupName, owner, basePadlock);

							if (nameSame && currentItem) {
								if (savedItem.color) currentItem.Color = cloneDeep(savedItem.color);
								if (savedItem.craft) {
									currentItem.Craft = cloneDeep(savedItem.craft);
								} else {
									delete currentItem.Craft;
								}
								copyRestoredProperties(currentItem, restoredTemplate);
								basePadlock = ensureValidatedDeviousLock(currentItem, groupName, owner, basePadlock);
								newItem = currentItem;
							} else {
								for (let i = Player.Appearance.length - 1; i >= 0; i--) {
									if (Player.Appearance[i]?.Asset?.Group?.Name === groupName) {
										Player.Appearance.splice(i, 1);
									}
								}
								Player.Appearance.push(restoredTemplate);
								newItem = restoredTemplate;
							}
						} else {
							for (let i = Player.Appearance.length - 1; i >= 0; i--) {
								if (Player.Appearance[i]?.Asset?.Group?.Name === groupName) {
									Player.Appearance.splice(i, 1);
								}
							}
							const difficulty = savedAsset.Difficulty;
							newItem = runDogsInternalAction(() =>
								InventoryWear(Player, savedItem.name, groupName, savedItem.color, difficulty, Player.MemberNumber, savedItem.craft, false)
							);
							if (!newItem || newItem.Asset?.Name !== savedItem.name) {
								logger.warn(`Unable to restore saved item ${savedItem.name} on ${groupName}`);
								continue;
							}
							newItem.Property ??= {};
							basePadlock = ensureValidatedDeviousLock(newItem, groupName, owner, basePadlock);
							ValidationSanitizeProperties(Player, newItem);
							basePadlock = ensureValidatedDeviousLock(newItem, groupName, owner, basePadlock);
						}

						if (newItem.Asset?.Name !== savedItem.name) {
							logger.warn(`Refusing to overwrite saved item ${savedItem.name} with ${newItem.Asset?.Name} on ${groupName}`);
							continue;
						}

						restoredGroups.push(groupName);
						const restoredDisplayName = newItem.Craft?.Name ? newItem.Craft.Name : newItem.Asset.Description;
						if (!padlockSame) {
							padlocksChangedItemNames.push(restoredDisplayName);
						} else {
							revertedTamperedItemNames.push(restoredDisplayName);
						}

						appearanceChanged = true;
						didRestoreAnySlot = true;
						sync = true;
					}
				}
			}

			if (ServerPlayerIsInChatRoom() && didRestoreAnySlot && !forceRestore) {
				if (padlocksChangedItemNames.length === 1) {
					messagesManager.sendAction(`Devious padlock appears again on ${getNickname(Player)}'s ${padlocksChangedItemNames[0]}`);
				}
				if (padlocksChangedItemNames.length > 1) {
					messagesManager.sendAction(`Devious padlock appears again on ${getNickname(Player)}'s: ${padlocksChangedItemNames.join(", ")}`);
				}
				if (revertedTamperedItemNames.length > 0 && Date.now() - lastItemTamperNoticeTime >= 3000) {
					lastItemTamperNoticeTime = Date.now();
					const uniqueItems = [...new Set(revertedTamperedItemNames)].join(", ");
					const wearerName = getNickname(Player);
					if (sourceCharacter && !sourceCharacter.IsPlayer()) {
						messagesManager.sendAction(
							pickRandomTaunt(ITEM_TAMPER_REVERT_TAUNTS_OTHER)(getNickname(sourceCharacter), wearerName, uniqueItems)
						);
					} else {
						messagesManager.sendAction(
							pickRandomTaunt(ITEM_TAMPER_REVERT_TAUNTS_SELF)(wearerName, uniqueItems)
						);
					}
				}
				if (deviousPadlockTriggerCooldown.count === 0) {
					deviousPadlockTriggerCooldown.firstTriggerTime = Date.now();
				}
				deviousPadlockTriggerCooldown.count++;
				if (deviousPadlockTriggerCooldown.count > DEVIOUS_PADLOCK_MAX_TRIGGER_COUNT) {
					deviousPadlockTriggerCooldown.count = 0;
					if ((Date.now() - deviousPadlockTriggerCooldown.firstTriggerTime) < DEVIOUS_PADLOCK_MINIMUM_FIRST_TRIGGER_INTERVAL) {
						deviousPadlockTriggerCooldown.state = true;
						messagesManager.sendAction(`[COOLDOWN] Devious padlocks were disabled for ${DEVIOUS_PADLOCK_COOLDOWN_TIME / (1000 * 60)} minutes, ask any keyholder to remove padlock which conflicts. Please disable DOGS mod if this message repeats`);
						setTimeout(() => {
							deviousPadlockTriggerCooldown.state = false;
							checkDeviousPadlocks(Player, false);
						}, DEVIOUS_PADLOCK_COOLDOWN_TIME);
					}
				}
			}
		}

		// Never auto-register unregistered locks during room sync / boot (forceRestore),
		// so stale or foreign lock flags can never silently spawn new locks under Player's ID.
		if (!forceRestore) {
			Player.Appearance.forEach((item) => {
				if (
					isDeviousLock(item) &&
					Object.values(BasePadlock).includes(item.Property?.LockedBy as BasePadlock)
				) {
					const groupName = item.Asset.Group.Name as AssetGroupItemName;
					if (
						!modStorage.deviousPadlock.itemGroups ||
						!modStorage.deviousPadlock.itemGroups[groupName]
					) {
						const actorMemberNumber =
							typeof sourceCharacter?.MemberNumber === "number"
								? sourceCharacter.MemberNumber
								: sourceMemberNumber;
						const isSelfActor = actorMemberNumber === Player.MemberNumber;
						const lockMemberNumber = Number(item.Property?.LockMemberNumber);
						const sourceMatchesLock =
							typeof actorMemberNumber === "number" &&
							(isSelfActor || !Number.isInteger(lockMemberNumber) || lockMemberNumber === actorMemberNumber);
						const actorCanPut =
							sourceCharacter !== null
								? canPutDeviousPadlock(groupName, sourceCharacter, Player)
								: (typeof actorMemberNumber === "number" && canPutDeviousPadlockByMemberNumber(groupName, actorMemberNumber, Player));

						if (
							typeof actorMemberNumber !== "number" ||
							!sourceMatchesLock ||
							!actorCanPut ||
							deviousPadlockTriggerCooldown.state
						) {
							delete item.Property.IsDeviousLock;
							delete (item.Property as Record<string, unknown>).HonestLock;
							runDogsInternalAction(() => InventoryUnlock(Player, groupName));
							appearanceChanged = true;
						} else {
							const ownerId = Number.isInteger(lockMemberNumber) ? lockMemberNumber : actorMemberNumber;
							registerDeviousPadlockInModStorage(groupName, ownerId);
							sync = true;
						}
					}
				}
			});
		}

		if (appearanceChanged) {
			runDogsInternalAction(() => CharacterRefresh(Player, false));
			for (const restoredGroup of restoredGroups) {
				const refreshedItem = InventoryGet(Player, restoredGroup);
				if (refreshedItem && modStorage.deviousPadlock.itemGroups?.[restoredGroup]) {
					modStorage.deviousPadlock.itemGroups[restoredGroup]!.item = getSavedItemData(refreshedItem);
				}
			}
			scheduleAppearancePush(forceRestore ? 900 : 350);
		}

		if (sync) {
			scheduleStorageSync(forceRestore ? 900 : 350);
		}
	} finally {
		isCheckingDeviousPadlocks = false;
	}
}

function checkDeviousPadlocksTimers(): void {
	syncOwnershipTransitions();

	if (!modStorage.deviousPadlock.itemGroups || deviousPadlockTriggerCooldown.state) return;
	let didUnlock = false;
	for (const _groupName in modStorage.deviousPadlock.itemGroups ?? {}) {
		const groupName = _groupName as AssetGroupItemName;
		const settings = getPadlockSettings(Player, groupName);
		const unlockTime = settings?.unlockTime;
		const item = InventoryGet(Player, groupName);
		if (!item) continue;
		if (unlockTime && new Date(unlockTime) < new Date()) {
			const itemName = smartGetItemName(item);
			// Protect an official Full-Ownership SlaveCollar from being stripped; all other items are removed cleanly
			const shouldRemoveItem =
				Boolean(settings?.removeItemOnTimerExpire) &&
				!(groupName === "ItemNeck" && item.Asset?.Name === "SlaveCollar" && Player.Ownership?.Stage === 1);

			delete modStorage.deviousPadlock.itemGroups[groupName];
			unsyncItemGroups([groupName], false);
			missingProtectedLockSince.delete(groupName);
			runDogsInternalAction(() => {
				if (item.Property) {
					delete item.Property.IsDeviousLock;
					delete (item.Property as Record<string, unknown>).HonestLock;
				}
				InventoryUnlock(Player, groupName);
				if (shouldRemoveItem) {
					InventoryRemove(Player, groupName);
				}
			});
			if (shouldRemoveItem) {
				messagesManager.sendAction(`The devious padlock opens and ${getNickname(Player)}'s ${itemName} falls off as the timer expires`);
			} else {
				messagesManager.sendAction(`The devious padlock opens on ${getNickname(Player)}'s ${itemName} with loud click`);
			}
			didUnlock = true;
		}
	}
	if (didUnlock) {
		refreshProtectedItemsCache(Player);
		runDogsInternalAction(() => CharacterRefresh(Player, false));
		scheduleStorageSync(250);
		scheduleAppearancePush(250);
	}

	// Safety watchdog: catches silent in-memory lock tampering (e.g. direct Appearance edits by cheat mods)
	if (
		modStorage.deviousPadlock?.state &&
		ServerPlayerIsInChatRoom() &&
		!isCheckingDeviousPadlocks &&
		Date.now() >= suppressSelfSyncUntil &&
		isExternalBypassContext()
	) {
		const now = Date.now();
		let needsRestore = false;

		for (const rawGroup of Object.keys(modStorage.deviousPadlock.itemGroups ?? {})) {
			const groupName = rawGroup as AssetGroupItemName;
			const settings = getPadlockSettings(Player, groupName);
			if (!settings) continue;
			const currentItem = InventoryGet(Player, groupName);
			const expectedBaseLock = resolveSafeBaseLock(Player, settings.owner, settings.baseLock);
			const isMissingOrUnlocked =
				!currentItem ||
				currentItem.Asset?.Name !== settings.item.name ||
				currentItem.Property?.LockedBy !== expectedBaseLock;

			if (isMissingOrUnlocked) {
				const firstSeen = missingProtectedLockSince.get(groupName);
				if (firstSeen === undefined) {
					missingProtectedLockSince.set(groupName, now);
				} else if (now - firstSeen >= 1500) {
					missingProtectedLockSince.delete(groupName);
					needsRestore = true;
				}
			} else {
				missingProtectedLockSince.delete(groupName);
			}
		}

		if (needsRestore) {
			checkDeviousPadlocks(null, false);
		}
	}
}

export async function hashCombination(combination: string): Promise<string> {
	const data = new TextEncoder().encode(combination);
	const hashBuffer = await crypto.subtle.digest("SHA-256", data);
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	const hashHex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
	return hashHex;
}

function applyEffectiveBaseLockToPadlock(groupName: AssetGroupItemName): boolean {
	const item = InventoryGet(Player, groupName);
	if (!item) return false;
	const padlockSettings = getPadlockSettings(Player, groupName);
	if (!padlockSettings) return false;
	if (item.Asset.Name !== padlockSettings.item.name) return false;
	const isLegacyPadlockState = Object.values(BasePadlock).includes(item.Property?.LockedBy as BasePadlock);
	if (!isDeviousLock(item) && !isLegacyPadlockState) return false;
	item.Property ??= {};
	item.Property.IsDeviousLock = true;
	if (padlockSettings.lockTag === HONEST_LOCK_MARKER) {
		(item.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
	}
	const previousLockedBy = item.Property.LockedBy;
	const previousLockMemberNumber = item.Property.LockMemberNumber;
	const baseLock = resolveSafeBaseLock(Player, padlockSettings.owner, padlockSettings.baseLock);
	const effectiveLockMemberNumber = getEffectiveLockMemberNumber(Player, padlockSettings.owner, baseLock);
	let changed = false;
	if (padlockSettings.baseLock && baseLock !== padlockSettings.baseLock) {
		modStorage.deviousPadlock.itemGroups![groupName]!.baseLock = baseLock;
		unsyncItemGroups([groupName], false);
		changed = true;
	}
	if (previousLockedBy !== baseLock || previousLockMemberNumber !== effectiveLockMemberNumber) {
		const appliedBaseLock = ensureValidatedDeviousLock(item, groupName, padlockSettings.owner, baseLock);
		modStorage.deviousPadlock.itemGroups![groupName]!.baseLock = appliedBaseLock;
		modStorage.deviousPadlock.itemGroups![groupName]!.item = getSavedItemData(item);
		changed = true;
	}
	return changed;
}

/**
 * Normalizes a padlock's syncable configuration so default values (e.g. undefined vs. false/empty)
 * are compared accurately and unchanged padlocks do not trigger sync chat messages.
 */
function normalizeSyncablePadlockConfig(config: SyncablePadlockConfig | null | undefined) {
	return {
		baseLock: config?.baseLock ?? BasePadlock.EXCLUSIVE,
		minimumRole: config?.minimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER,
		memberNumbers: [...new Set(sanitizeMemberNumbers(config?.memberNumbers))].sort((a, b) => a - b),
		note: config?.note ?? "",
		preventCheatCommands: Boolean(config?.preventCheatCommands),
		preventCheatButtons: Boolean(config?.preventCheatButtons),
		unlockTime: config?.unlockTime?.trim() ?? "",
		removeItemOnTimerExpire: Boolean(config?.removeItemOnTimerExpire),
		combination: config?.combination?.hash
			? { type: config.combination.type, hash: config.combination.hash }
			: null,
		combinationHint: sanitizeCombinationHint(config?.combinationHint),
		multiStepUnlock: Boolean(config?.multiStepUnlock)
	};
}

/**
 * Posts a compact chat action listing all items whose Devious Padlock configuration
 * actually changed during a sync operation. Does nothing if no item was modified.
 */
export function announceSyncedPadlocks(
	actor: Character,
	target: Character,
	changedGroups: AssetGroupItemName[]
): void {
	const uniqueChanged = [...new Set(changedGroups)];
	if (uniqueChanged.length === 0 || !ServerPlayerIsInChatRoom()) return;

	const itemNames = uniqueChanged.map((groupName) => {
		const wornItem = InventoryGet(target, groupName);
		if (wornItem) return smartGetItemName(wornItem);
		return getPadlockSettings(target, groupName)?.item?.name ?? groupName;
	});

	if (actor.IsPlayer() && target.IsPlayer()) {
		if (itemNames.length === 1) {
			messagesManager.sendAction(
				`${getNickname(Player)} synced devious padlock configuration on <possessive> ${itemNames[0]}`
			);
		} else {
			messagesManager.sendAction(
				`${getNickname(Player)} synced devious padlock configurations on <possessive> items: ${itemNames.join(", ")}`
			);
		}
		return;
	}

	if (itemNames.length === 1) {
		messagesManager.sendAction(
			`${getNickname(actor)} synced devious padlock configuration on ${getNickname(target)}'s ${itemNames[0]}`
		);
	} else {
		messagesManager.sendAction(
			`${getNickname(actor)} synced devious padlock configurations on ${getNickname(target)}'s items: ${itemNames.join(", ")}`
		);
	}
}

export function syncPadlockConfigurationWithItemGroups(
	groupNames: AssetGroupItemName[],
	config: SyncablePadlockConfig,
	push = true
): AssetGroupItemName[] {
	const uniqueGroupNames = [...new Set(groupNames)].filter((g) => Boolean(modStorage.deviousPadlock?.itemGroups?.[g]));
	if (uniqueGroupNames.length === 0) return [];

	// Snapshot effective normalized settings before syncing so we only report actually modified items
	const beforeByGroup = new Map<AssetGroupItemName, ReturnType<typeof normalizeSyncablePadlockConfig>>();
	for (const groupName of uniqueGroupNames) {
		beforeByGroup.set(groupName, normalizeSyncablePadlockConfig(getPadlockSettings(Player, groupName)));
	}

	unsyncItemGroups(uniqueGroupNames, false);
	modStorage.deviousPadlock.synced ??= [];
	const sameConfig = modStorage.deviousPadlock.synced.find(({ groupNames: existingGroups, ...rest }) => isEqual(rest, config));
	if (sameConfig) {
		sameConfig.groupNames = [...new Set([...sameConfig.groupNames, ...uniqueGroupNames])];
	} else {
		modStorage.deviousPadlock.synced.push({
			...cloneDeep(config),
			groupNames: uniqueGroupNames
		});
	}
	let shouldPushChatRoomUpdate = false;
	for (const groupName of uniqueGroupNames) {
		if (applyEffectiveBaseLockToPadlock(groupName)) {
			shouldPushChatRoomUpdate = true;
		}
	}

	const changedGroups: AssetGroupItemName[] = [];
	for (const groupName of uniqueGroupNames) {
		const beforeConfig = beforeByGroup.get(groupName);
		const afterConfig = normalizeSyncablePadlockConfig(getPadlockSettings(Player, groupName));
		if (!isEqual(beforeConfig, afterConfig)) {
			changedGroups.push(groupName);
		}
	}

	if (shouldPushChatRoomUpdate && ServerPlayerIsInChatRoom()) {
		runDogsInternalAction(() => ChatRoomCharacterUpdate(Player));
	}
	refreshProtectedItemsCache(Player);
	if (push) syncStorage();
	return changedGroups;
}

export function unsyncItemGroups(groupNames: AssetGroupItemName[], push = true) {
	if (!modStorage.deviousPadlock.synced) return;
	modStorage.deviousPadlock.synced = modStorage.deviousPadlock.synced.map((config) => {
		config.groupNames ??= [];
		config.groupNames = config.groupNames.filter((g) => !groupNames.includes(g));
		return config;
	}).filter((config) => config.groupNames.length > 0);
	if (push) syncStorage();
}

export function isItemGroupSynced(target: Character, groupName: AssetGroupItemName): boolean {
	if (target.IsPlayer()) {
		if (!modStorage.deviousPadlock.synced) return false;
		return modStorage.deviousPadlock.synced.some((config) => config.groupNames?.includes(groupName));
	}
	if (!target.DOGS?.deviousPadlock?.synced) return false;
	return target.DOGS.deviousPadlock.synced.some((config) => config.groupNames?.includes(groupName));
}

export function getSyncConfigOfItemGroup(target: Character, groupName: AssetGroupItemName): SyncablePadlockConfig | null {
	if (target.IsPlayer()) {
		if (!modStorage.deviousPadlock.synced) return null;
		const config = modStorage.deviousPadlock.synced.find((c) => c.groupNames.includes(groupName));
		if (!config) return null;
		const { groupNames, ...syncConfig } = config;
		return syncConfig;
	}
	if (!target.DOGS?.deviousPadlock?.synced) return null;
	const config = target.DOGS.deviousPadlock.synced.find((c) => c.groupNames.includes(groupName));
	if (!config) return null;
	const { groupNames, ...syncConfig } = config;
	return syncConfig;
}

export function isItemGroupSyncedWithConfig(
	target: Character,
	groupName: AssetGroupItemName,
	config: SyncablePadlockConfig
): boolean {
	if (target.IsPlayer()) {
		if (!modStorage.deviousPadlock.synced) return false;
		return modStorage.deviousPadlock.synced.some((c) => {
			const { groupNames, ..._c } = c;
			return groupNames?.includes(groupName) && isEqual(_c, config);
		});
	}
	if (!target.DOGS?.deviousPadlock?.synced) return false;
	return target.DOGS.deviousPadlock.synced.some((c) => {
		const { groupNames, ..._c } = c;
		return groupNames?.includes(groupName) && isEqual(_c, config);
	});
}

export async function loadDeviousPadlock(): Promise<void> {
	if (hasLoadedDeviousPadlock) return;
	try {
		await waitFor(padlockAssetIsReady);
	} catch {
		logger.error("DeviousPadlock boot timed out: ItemMisc asset group is not ready");
		return;
	}

	createDeviousPadlock();
	hasLoadedDeviousPadlock = true;
	lastKnownOwnershipStage = typeof Player?.Ownership?.Stage === "number" ? Player.Ownership.Stage : null;
	lastKnownOwnerMemberNumber = typeof Player?.Ownership?.MemberNumber === "number" ? Player.Ownership.MemberNumber : null;
	let needsSync = pruneOrphanedSyncEntries();
	if (enforceImmersiveSettings()) {
		needsSync = true;
	}
	let shouldPushChatRoomUpdate = false;

	Object.keys(modStorage.deviousPadlock.itemGroups ?? {}).forEach((g) => {
		const groupName = g as AssetGroupItemName;
		const itemGroup = modStorage.deviousPadlock.itemGroups![groupName]!;
		const padlockSettings = getPadlockSettings(Player, groupName);
		if (!padlockSettings) return;
		const baseLock = padlockSettings.baseLock;
		if (
			baseLock === BasePadlock.LOVERS &&
			getLoverMemberNumbers(Player).length === 0
		) {
			delete modStorage.deviousPadlock.itemGroups![groupName];
			unsyncItemGroups([groupName], false);
			needsSync = true;
			return;
		}
		if (
			baseLock === BasePadlock.OWNER &&
			Player.IsOwned() === false
		) {
			delete modStorage.deviousPadlock.itemGroups![groupName];
			unsyncItemGroups([groupName], false);
			needsSync = true;
			return;
		}
		if (
			groupName === "ItemNeck" &&
			Player.Ownership?.Stage === 1 &&
			itemGroup.item.name !== "SlaveCollar" &&
			InventoryGet(Player, "ItemNeck")?.Asset?.Name === "SlaveCollar"
		) {
			delete modStorage.deviousPadlock.itemGroups![groupName];
			unsyncItemGroups([groupName], false);
			needsSync = true;
			return;
		}
		if (
			groupName === "ItemNeck" &&
			itemGroup.item.name === "SlaveCollar" &&
			Player.Ownership?.Stage !== 1
		) {
			delete modStorage.deviousPadlock.itemGroups![groupName];
			unsyncItemGroups([groupName], false);
			needsSync = true;
			return;
		}
		const appearanceItem = ServerBundledItemToAppearanceItem(Player.AssetFamily, {
			Name: itemGroup.item.name,
			Color: itemGroup.item.color,
			Craft: itemGroup.item.craft,
			Property: itemGroup.item.property,
			Group: groupName
		});
		if (!appearanceItem) {
			delete modStorage.deviousPadlock.itemGroups![groupName];
			unsyncItemGroups([groupName], false);
			needsSync = true;
			return;
		}
		const changed = ValidationSanitizeProperties(Player, appearanceItem);
		if (changed) {
			modStorage.deviousPadlock.itemGroups![groupName]!.item = getSavedItemData(appearanceItem);
			needsSync = true;
		}
		if (applyEffectiveBaseLockToPadlock(groupName)) {
			needsSync = true;
			shouldPushChatRoomUpdate = true;
		}
	});
	if (pruneOrphanedSyncEntries()) {
		needsSync = true;
	}
	if (shouldPushChatRoomUpdate) {
		scheduleAppearancePush(900);
	}
	if (needsSync) {
		scheduleStorageSync(900);
	}
	checkDeviousPadlocks(Player, true);
	setInterval(checkDeviousPadlocksTimers, 1000);

	window.InspectDeviousPadlockBackground = "Sheet";
	window.InspectDeviousPadlockLoad = async () => {
		if (!CurrentCharacter || !CurrentCharacter.FocusGroup) return;
		const groupName = CurrentCharacter.FocusGroup.Name as AssetGroupItemName;
		if (!getPadlockSettings(CurrentCharacter, groupName)) {
			if (ChatRoomData !== null) CommonSetScreen("Online", "ChatRoom");
			else CommonSetScreen("Room", "MainHall");
			return;
		}
		syncRemoteDeviousLockFlags(CurrentCharacter);
		setSubscreen(
			new DeviousPadlockSettingsSubscreen({
				mode: "inspect-padlock",
				itemGroup: CurrentCharacter.FocusGroup,
				target: CurrentCharacter
			})
		);
	};
	window.InspectDeviousPadlockRun = () => {
		getCurrentSubscreen()?.run?.();
	};
	window.InspectDeviousPadlockClick = () => {
		getCurrentSubscreen()?.click?.();
	};
	window.InspectDeviousPadlockResize = () => {
		getCurrentSubscreen()?.resize?.();
	};

	if (typeof ServerPlayerChatRoom?.register === "function") {
		ServerPlayerChatRoom.register({
			screen: "InspectDeviousPadlock" as ScreenName,
			callback: () => getCurrentSubscreen() instanceof DeviousPadlockSettingsSubscreen
		});
	}

	messagesManager.onPacket("putDeviousPadlock", (data, sender) => {
		const payload = data as { groupName?: string; targetMemberNumber?: number } | undefined;
		const groupName = payload?.groupName as AssetGroupItemName | undefined;
		if (
			typeof payload?.targetMemberNumber === "number" &&
			payload.targetMemberNumber !== Player.MemberNumber
		) {
			return;
		}
		if (!groupName || !sender || typeof sender.MemberNumber !== "number") return;
		const group = AssetGroupGet("Female3DCG", groupName);
		if (!group || !group.IsItem()) return;
		if (!modStorage.deviousPadlock?.state || deviousPadlockTriggerCooldown.state) return;
		if (!canPutDeviousPadlock(groupName, sender, Player)) return;
		if (modStorage.deviousPadlock?.itemGroups?.[groupName]) return;

		pendingRemoteDeviousPadlocks.set(groupName, {
			ownerId: sender.MemberNumber,
			expiresAt: Date.now() + 8000
		});

		if (!tryRegisterPendingRemotePadlock(groupName)) {
			window.setTimeout(() => tryRegisterPendingRemotePadlock(groupName), 300);
			window.setTimeout(() => tryRegisterPendingRemotePadlock(groupName), 1000);
		}
	});

	messagesManager.onPacket("changePadlockSettings", UpdatePadlockMessageDto, async (data: UpdatePadlockMessageDto, sender) => {
		// Reject packets targeted at a different player in the room
		if (
			typeof data.targetMemberNumber === "number" &&
			data.targetMemberNumber !== Player.MemberNumber
		) {
			return;
		}
		const result = await validatePadlockSettingsUpdate(sender, data.config, data.groupName);
		if (!result.valid) {
			logger.warn("Ignored invalid padlock update packet:", data);
			return;
		}
		await changePadlockSettings(data.groupName, result.data);
		const updatedItem = InventoryGet(Player, data.groupName);
		if (updatedItem) {
			const itemName = smartGetItemName(updatedItem);
			messagesManager.sendAction(
				`${getNickname(sender)} changed devious padlock's configurations on ${getNickname(Player)}'s ${itemName}`
			);
		}
	});

	messagesManager.onPacket(
		"syncPadlockConfigurations",
		SyncPadlockMessageDto,
		async (data: SyncPadlockMessageDto, sender) => {
			// STRICT TARGET CHECK: Older DOGS versions broadcast sync packets to the entire room without a target.
			// Only accept sync packets explicitly addressed to Player.MemberNumber so locks can never leak across players.
			if (data.targetMemberNumber !== Player.MemberNumber) {
				logger.warn("Ignored syncPadlockConfigurations packet not explicitly addressed to this player:", data);
				return;
			}

			const groupedByConfig: Array<{
				config: SyncablePadlockConfig;
				groups: AssetGroupItemName[];
			}> = [];

			for (const groupName of data.groupNames) {
				const existingBefore = getPadlockSettings(Player, groupName);
				const result = await validatePadlockSettingsUpdate(sender, data.settings, groupName);
				if (!result.valid) continue;
				const validatedSyncConfig = await buildValidatedSyncConfig(result.data);
				// Preserve existing memberNumbers if the sender is not authorized to change memberNumbers on this lock
				if (validatedSyncConfig.memberNumbers === undefined && existingBefore?.memberNumbers?.length) {
					validatedSyncConfig.memberNumbers = [...existingBefore.memberNumbers];
				}
				const existingBucket = groupedByConfig.find((bucket) => isEqual(bucket.config, validatedSyncConfig));
				if (existingBucket) {
					existingBucket.groups.push(groupName);
				} else {
					groupedByConfig.push({
						config: validatedSyncConfig,
						groups: [groupName]
					});
				}
			}

			const changedGroups: AssetGroupItemName[] = [];
			for (const bucket of groupedByConfig) {
				changedGroups.push(...syncPadlockConfigurationWithItemGroups(bucket.groups, bucket.config, false));
			}
			if (groupedByConfig.length > 0) {
				syncStorage();
			}
			announceSyncedPadlocks(sender, Player, changedGroups);
		}
	);

	messagesManager.onPacket("removePadlock", RemovePadlockMessageDto, async (data: RemovePadlockMessageDto, sender) => {
		if (
			typeof data.targetMemberNumber === "number" &&
			data.targetMemberNumber !== Player.MemberNumber
		) {
			return;
		}
		const itemGroups = (modStorage.deviousPadlock.itemGroups ??= {});
		const groupName = data.groupName;
		const item = InventoryGet(Player, groupName);
		if (!item) return;

		const currentSettings = getPadlockSettings(Player, groupName);
		if (itemGroups[groupName] && currentSettings?.combination?.hash) {
			if (isMultiStepUnlockActive(currentSettings) && !canUnlockPadlock(groupName, sender, Player)) {
				logger.warn("Ignored removePadlock packet: Multi-Step Unlock requires unlock permission:", data);
				return;
			}
			if (
				await hashCombination(data.combination) ===
				currentSettings.combination.hash
			) {
				const itemName = smartGetItemName(item);
				delete modStorage.deviousPadlock.itemGroups[data.groupName];
				unsyncItemGroups([data.groupName], false);
				runDogsInternalAction(() => {
					InventoryUnlock(Player, data.groupName);
					ChatRoomCharacterUpdate(Player);
				});
				syncStorage();
				messagesManager.sendAction(
					`${getNickname(sender)} entered the correct combination and devious padlock was unlocked on ${getNickname(Player)}'s ${itemName}`
				);
			}
		}
	});

	Object.values(BasePadlock).forEach((baseLock) => {
		if (baseLock === BasePadlock.LOVERS) return;
		safeHookOptional(`InventoryItemMisc${baseLock}DrawHook`, HookPriority.ADD_BEHAVIOR, (args, next) => {
			if (!CurrentCharacter || !CurrentCharacter.FocusGroup) return next(args);
			const item = InventoryGet(CurrentCharacter, CurrentCharacter.FocusGroup.Name);
			if (item && isDeviousLock(item, CurrentCharacter) && (CurrentCharacter.IsPlayer() || CurrentCharacter.DOGS)) {
				inspectDeviousPadlock();
				return;
			}
			return next(args);
		});
	});

	// Standard DOGS unlock permission check (runs at ADD_BEHAVIOR so external mods are NOT overridden when anti-cheat buttons are disabled)
	safeHookOptional("DialogCanUnlock", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const [target, item] = args;
		const itemGroupName = resolvePadlockGroupName(target, item);
		if (itemGroupName && isDeviousPadlockOrLockedItem(item, target) && (target.IsPlayer() || target.DOGS)) {
			const settings = getPadlockSettings(target, itemGroupName);
			if (!settings) return next(args);
			if (isConfiguringLockedItemState(target, item)) {
				return hasKeyToPadlock(itemGroupName, Player, target);
			}
			return canDirectUnlockPadlock(itemGroupName, Player, target);
		}
		return next(args);
	});

	// Run strict DOGS padlock permission checks above other mods (e.g. BCX, HeartLock, AFC)
	// that register OVERRIDE_BEHAVIOR hooks earlier during startup.
	const TOP_HOOK_PRIORITY = (
		(HookPriority as unknown as { TOP?: number }).TOP ?? (HookPriority.OVERRIDE_BEHAVIOR + 1)
	) as HookPriority;

	// Strict TOP-priority hook:
	// 1) Grants state-editing access inside Extended Item screens for authorized keyholders (incl. Member Numbers on Owner/Lovers locks)
	// 2) Grants direct unlock access for authorized unlockers (or lock creator when Multi-Step Unlock 2FA is active)
	// 3) Strictly blocks direct unlock when Multi-Step Unlock (2FA) or preventCheatButtons/cheat-command protection applies
	safeHookOptional("DialogCanUnlock", TOP_HOOK_PRIORITY, (args, next) => {
		const [target, item] = args;
		const itemGroupName = resolvePadlockGroupName(target, item);
		if (
			target &&
			itemGroupName &&
			isDeviousPadlockOrLockedItem(item, target) &&
			(target.IsPlayer() || target.DOGS)
		) {
			const settings = getPadlockSettings(target, itemGroupName);
			if (settings) {
				if (isConfiguringLockedItemState(target, item) && hasKeyToPadlock(itemGroupName, Player, target)) {
					return true;
				}
				if (canDirectUnlockPadlock(itemGroupName, Player, target)) {
					return true;
				}
				if (isMultiStepUnlockActive(settings) || isGroupProtectedNow(itemGroupName, target)) {
					return false;
				}
			}
		}
		return next(args);
	});

	// Track Extended Item validation calls so DialogCanUnlock knows BC is checking item state editing, not padlock removal
	[
		"ExtendedItemRequirementCheckMessage",
		"ExtendedItemValidate"
	].forEach((fnName) => {
		safeHookOptional(fnName, HookPriority.ADD_BEHAVIOR, (args, next) => {
			extendedItemStateCheckDepth++;
			try {
				return next(args);
			} finally {
				extendedItemStateCheckDepth--;
			}
		});
	});

	// Allow authorized DOGS keyholders (e.g. lock creators and Member Numbers on OwnerPadlock / LoversPadlock)
	// to interact with / unlock according to DOGS rules, while non-DOGS players remain natively blocked by Bondage Club.
	safeHookOptional("InventoryOwnerOnlyItem", TOP_HOOK_PRIORITY, (args, next) => {
		const item = args[0] as Item | undefined;
		if (canBypassBaseLockRestrictionForItem(item, "owner")) {
			return false;
		}
		return next(args);
	});

	safeHookOptional("InventoryLoverOnlyItem", TOP_HOOK_PRIORITY, (args, next) => {
		const item = args[0] as Item | undefined;
		if (canBypassBaseLockRestrictionForItem(item, "lover")) {
			return false;
		}
		return next(args);
	});

	// Ensure BC dialog checks recognize lock creators while a DOGS LoversPadlock slot is focused
	safeHookOptional("DialogIsLover", TOP_HOOK_PRIORITY, (args, next) => {
		const target = (args[0] as Character | undefined) ?? CurrentCharacter;
		const focusGroup = target?.FocusGroup?.Name as AssetGroupItemName | undefined;
		if (target && focusGroup && (target.IsPlayer() || target.DOGS)) {
			const wornItem = InventoryGet(target, focusGroup);
			const settings = getPadlockSettings(target, focusGroup);
			if (
				settings &&
				wornItem &&
				isDeviousLock(wornItem, target) &&
				(wornItem.Property?.LockedBy === BasePadlock.LOVERS || settings.baseLock === BasePadlock.LOVERS) &&
				canDirectUnlockPadlock(focusGroup, Player, target)
			) {
				return true;
			}
		}
		return next(args);
	});

	safeHookOptional("InventoryUnlock", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		const [target, itemOrGroupName] = args;
		const item = typeof itemOrGroupName === "string" ? InventoryGet(target, itemOrGroupName) : itemOrGroupName;
		const resolvedGroupName = (
			typeof itemOrGroupName === "string" ? itemOrGroupName : resolvePadlockGroupName(target, item)
		) as AssetGroupItemName | undefined;

		if (
			target &&
			isExternalBypassContext() &&
			isGroupProtectedNow(resolvedGroupName, target)
		) {
			notifyCheatBypassAttempt("unlock button", target);
			return;
		}

		if (isDeviousPadlockOrLockedItem(item, target)) {
			const groupName = resolvedGroupName;
			const targetItem = groupName ? InventoryGet(target, groupName) : null;
			if (item?.Property) {
				delete item.Property.IsDeviousLock;
				delete (item.Property as Record<string, unknown>).HonestLock;
			}
			if (targetItem?.Property) {
				delete targetItem.Property.IsDeviousLock;
				delete (targetItem.Property as Record<string, unknown>).HonestLock;
			}
			if (target?.IsPlayer() && groupName) {
				if (
					modStorage.deviousPadlock?.itemGroups?.[groupName] &&
					(canDirectUnlockPadlock(groupName, Player, Player) || safewordActiveDepth > 0)
				) {
					delete modStorage.deviousPadlock.itemGroups[groupName];
					unsyncItemGroups([groupName], false);
					syncStorage();
				}
			} else if (isRemoteControlTargetCharacter(target) && groupName) {
				unmarkRemoteControlDeviousPadlock(groupName);
				if (target.DOGS?.deviousPadlock?.itemGroups?.[groupName]) {
					delete target.DOGS.deviousPadlock.itemGroups[groupName];
				}
			}
		}
		return next(args);
	});

	// Install capture-phase Enter guard and track official BC safeword/sync/leash/ownership paths
	installCheatCommandKeyGuard();

	["ChatRoomSafewordRevert", "ChatRoomSafewordRelease"].forEach((fnName) => {
		safeHookOptional(fnName, HookPriority.ADD_BEHAVIOR, (args, next) => {
			safewordActiveDepth++;
			try {
				return next(args);
			} finally {
				safewordActiveDepth--;
			}
		});
	});

	// Allow official Bondage Club ownership ceremonies (Trial -> Full Slave Collar & ownership breakup)
	// to run without triggering anti-cheat, then cleanly sync/release affected collar or owner locks.
	["ServerAccountOwnership", "ChatRoomOwnershipOption", "ChatRoomAcceptCollar", "ChatRoomBreakOwnership"].forEach((fnName) => {
		safeHookOptional(fnName, HookPriority.ADD_BEHAVIOR, (args, next) => {
			ownershipCeremonyDepth++;
			let ret: unknown;
			try {
				ret = next(args);
				syncOwnershipTransitions(true);
			} finally {
				ownershipCeremonyDepth--;
			}
			return ret;
		});
	});

	// Allow official room leaves initiated by another player pulling your leash or kicking/forcing you out
	["ChatRoomForceLeave", "ChatRoomJoinLeash", "ChatRoomKicked"].forEach((fnName) => {
		safeHookOptional(fnName, HookPriority.ADD_BEHAVIOR, (args, next) => {
			markLegitLeashLeave(4000);
			remoteSyncDepth++;
			try {
				return next(args);
			} finally {
				remoteSyncDepth--;
			}
		});
	});

	safeHookOptional("ChatRoomSyncMemberLeave", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const data = args[0] as { SourceMemberNumber?: number } | undefined;
		const leashHolder = (window as unknown as { ChatRoomLeashPlayer?: number | null }).ChatRoomLeashPlayer;
		const isPulledByLeashHolder =
			typeof leashHolder === "number" &&
			leashHolder > 0 &&
			data?.SourceMemberNumber === leashHolder;

		if (isPulledByLeashHolder) {
			markLegitLeashLeave(5000);
			remoteSyncDepth++;
			try {
				return next(args);
			} finally {
				remoteSyncDepth--;
			}
		}
		return next(args);
	});

	safeHookOptional("ServerAccountBeep", HookPriority.OBSERVE, (args, next) => {
		const data = args[0] as { BeepType?: string } | undefined;
		if (data?.BeepType === "Leash") {
			markLegitLeashLeave(6000);
		}
		return next(args);
	});

	safeHookOptional("ChatRoomSyncMemberJoin", HookPriority.OBSERVE, (args, next) => {
		let ret: unknown;
		remoteSyncDepth++;
		try {
			ret = next(args);
		} finally {
			remoteSyncDepth--;
		}
		if (Array.isArray(ChatRoomCharacter)) {
			ChatRoomCharacter.forEach((c) => {
				syncRemoteDeviousLockFlags(c);
				refreshProtectedItemsCache(c);
			});
		}
		return ret;
	});

	// Single-slot release: only block if that specific slot is protected; full release selectively preserves protected slots
	safeHookOptional("CharacterRelease", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		const target = args[0] as Character | undefined;
		const groupName = args[1] as AssetGroupItemName | undefined;
		if (
			target &&
			ServerPlayerIsInChatRoom() &&
			isExternalBypassContext()
		) {
			if (typeof groupName === "string") {
				if (isGroupProtectedNow(groupName, target)) {
					notifyCheatBypassAttempt("release button", target);
					return;
				}
			} else if (hasAnyProtectedSlotNow(target)) {
				const snapshots = snapshotProtectedItems(target);
				const memberKey = typeof target.MemberNumber === "number" ? target.MemberNumber : -1;
				activeProtectedSnapshots.set(memberKey, snapshots);
				let ret: unknown;
				try {
					ret = next(args);
				} finally {
					const { tampered } = restoreProtectedSlotsOnCharacter(target, snapshots);
					activeProtectedSnapshots.delete(memberKey);
					if (tampered) {
						notifyCheatBypassAttempt("release button", target);
					}
				}
				return ret;
			}
		}
		return next(args);
	});

	// Selectively shield ONLY protected slots during full-body release/escape calls so unprotected items still open
	[
		"CharacterReleaseTotal",
		"CharacterReleaseFromLock",
		"CharacterReleaseNoLock",
		"CharacterReleaseFromRestraint"
	].forEach((fnName) => {
		safeHookOptional(fnName, HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
			const target = args[0] as Character | undefined;
			if (
				target &&
				ServerPlayerIsInChatRoom() &&
				isExternalBypassContext() &&
				hasAnyProtectedSlotNow(target)
			) {
				const snapshots = snapshotProtectedItems(target);
				const memberKey = typeof target.MemberNumber === "number" ? target.MemberNumber : -1;
				activeProtectedSnapshots.set(memberKey, snapshots);
				let ret: unknown;
				try {
					ret = next(args);
				} finally {
					const { tampered } = restoreProtectedSlotsOnCharacter(target, snapshots);
					activeProtectedSnapshots.delete(memberKey);
					if (tampered) {
						notifyCheatBypassAttempt("release button", target);
					}
				}
				return ret;
			}
			return next(args);
		});
	});

	// Block removing a protected Devious Padlock slot via mod buttons (self and other players)
	safeHookOptional("InventoryRemove", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		const target = args[0] as Character | undefined;
		const groupName = args[1] as AssetGroupItemName | undefined;
		if (
			target &&
			isExternalBypassContext() &&
			isGroupProtectedNow(groupName, target)
		) {
			notifyCheatBypassAttempt("remove item button", target);
			return;
		}
		return next(args);
	});

	// Block replacing a protected Devious Padlock slot via mod buttons (without blocking benign animation mods like BCAR/Seidr)
	safeHookOptional("InventoryWear", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		const target = args[0] as Character | undefined;
		const groupName = args[2] as AssetGroupItemName | undefined;
		if (
			target &&
			isExternalBypassContext() &&
			isGroupProtectedNow(groupName, target)
		) {
			notifyCheatBypassAttempt("replace locked item", target);
			return InventoryGet(target, groupName as AssetGroupName);
		}
		return next(args);
	});

	// Selectively protect locked slots in ServerAppearanceLoadFromBundle while letting unprotected slots update
	safeHookOptional("ServerAppearanceLoadFromBundle", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		const target = args[0] as Character | undefined;
		const bundle = args[2] as Array<{ Group?: string; Name?: string; Property?: ItemPropertiesMinimized }> | undefined;
		if (
			target &&
			CurrentScreen === "ChatRoom" &&
			ServerPlayerIsInChatRoom() &&
			isExternalBypassContext() &&
			hasAnyProtectedSlotNow(target) &&
			Array.isArray(bundle)
		) {
			const { tampered, unrestorable } = sanitizeBundleForProtectedSlots(target, bundle);
			if (tampered) {
				notifyCheatBypassAttempt("outfit/appearance override", target);
				if (unrestorable) return;
			}
		}
		return next(args);
	});

	// Block force-leave (/leave, /quit, mod buttons) whenever the player is not allowed to leave the room
	safeHookOptional("ChatRoomLeave", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		const chatRoomCanLeaveFn = (window as unknown as { ChatRoomCanLeave?: () => boolean }).ChatRoomCanLeave;
		if (
			ServerPlayerIsInChatRoom() &&
			isExternalBypassContext() &&
			!isLegitLeashLeaveAllowed() &&
			(hasPreventCheatButtonsActive(Player) || hasPreventCheatCommandsActive(Player)) &&
			typeof chatRoomCanLeaveFn === "function" &&
			!chatRoomCanLeaveFn()
		) {
			notifyCheatBypassAttempt("force-leave", Player);
			return;
		}
		return next(args);
	});

	// Block unauthorized wardrobe bypasses (e.g. /wardrobe or mod wardrobe buttons) while bound / unable to change clothes
	safeHookOptional("CharacterAppearanceLoadCharacter", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		const target = args[0] as Character | undefined;
		if (
			target &&
			ServerPlayerIsInChatRoom() &&
			!remoteControlIsInteracting &&
			isExternalBypassContext() &&
			(hasPreventCheatButtonsActive(Player) || hasPreventCheatCommandsActive(Player))
		) {
			const canChangeOwn = typeof Player.CanChangeOwnClothes === "function"
				? Player.CanChangeOwnClothes()
				: Player.CanInteract();
			if ((target.IsPlayer() && (!Player.CanInteract() || !canChangeOwn)) || (!target.IsPlayer() && !Player.CanInteract())) {
				notifyCheatBypassAttempt("wardrobe bypass", target);
				return;
			}
		}
		return next(args);
	});

	safeHookOptional("InventoryLock", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const [C, Item, Lock, MemberNumber] = args as [Character, Item | AssetGroupName, Item | AssetLockType, null | number | string];
		const lockName = typeof Lock === "string" ? Lock : Lock?.Asset?.Name;
		if (lockName === deviousPadlock.Name) {
			args[2] = BasePadlock.EXCLUSIVE;
			const targetItemBefore = typeof Item === "string" ? InventoryGet(C, Item) : Item;
			if (targetItemBefore) {
				targetItemBefore.Property ??= {};
				targetItemBefore.Property.IsDeviousLock = true;
				(targetItemBefore.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
			}
			const ret = next(args);
			const targetItemAfter = typeof Item === "string" ? InventoryGet(C, Item) : Item;
			if (targetItemAfter) {
				targetItemAfter.Property ??= {};
				targetItemAfter.Property.IsDeviousLock = true;
				(targetItemAfter.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
				const groupName = targetItemAfter.Asset?.Group?.Name as AssetGroupItemName | undefined;
				if (C && groupName) {
					if (C.IsPlayer()) {
						const parsedOwner = Number(MemberNumber ?? Player.MemberNumber);
						const ownerId = Number.isInteger(parsedOwner) ? parsedOwner : Player.MemberNumber;
						registerDeviousPadlockInModStorage(groupName, ownerId);
						syncStorage();
					} else if (isRemoteControlTargetCharacter(C)) {
						const parsedOwner = Number(MemberNumber ?? Player.MemberNumber);
						const ownerId = Number.isInteger(parsedOwner) ? parsedOwner : Player.MemberNumber;
						markRemoteControlDeviousPadlock(groupName);
						if (C.DOGS) {
							C.DOGS.deviousPadlock ??= {};
							C.DOGS.deviousPadlock.itemGroups ??= {};
							C.DOGS.deviousPadlock.itemGroups[groupName] = {
								item: { name: targetItemAfter.Asset.Name },
								owner: ownerId,
								lockTag: HONEST_LOCK_MARKER,
								lockedAt: new Date().toISOString()
							};
						}
					} else if (C.DOGS) {
						messagesManager.sendPacket("putDeviousPadlock", {
							groupName,
							targetMemberNumber: C.MemberNumber
						}, C.MemberNumber);
					}
				}
			}
			return ret;
		}
		return next(args);
	});

	safeHookOptional("ItemPropertiesCompress", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const item = args[0] as Item | undefined;
		const result = next(args);

		if (!result || typeof result !== "object") return result;

		if (
			item?.Property?.IsDeviousLock === true ||
			(typeof item?.Property?.LockMessage === "string" && item.Property.LockMessage.startsWith("\u200b"))
		) {
			(result as Record<string, unknown>).IsDeviousLock = true;
		}
		if ((item?.Property as Record<string, unknown> | undefined)?.HonestLock === HONEST_LOCK_MARKER) {
			(result as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
		}

		return result;
	});

	safeHookOptional("ItemPropertiesDecompress", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const item = args[0] as Item | undefined;
		const properties = args[1] as ItemPropertiesMinimized | undefined;
		const result = next(args);

		if (!item?.Property) return result;

		const lockedBy = item.Property.LockedBy;
		const isBaseLock =
			!!lockedBy && Object.values(BasePadlock).includes(lockedBy as BasePadlock);

		if (!isBaseLock) return result;

		const fromPayload = properties != null && (properties as Record<string, unknown>).IsDeviousLock === true;
		const fromItem = item.Property.IsDeviousLock === true;
		const fromMarker =
			typeof item.Property.LockMessage === "string" &&
			item.Property.LockMessage.startsWith("\u200b");

		if (fromPayload || fromItem || fromMarker) {
			item.Property.IsDeviousLock = true;
		}

		const honestFromPayload = properties != null && (properties as Record<string, unknown>).HonestLock === HONEST_LOCK_MARKER;
		const honestFromItem = (item.Property as Record<string, unknown>).HonestLock === HONEST_LOCK_MARKER;
		if (honestFromPayload || honestFromItem) {
			(item.Property as Record<string, unknown>).HonestLock = HONEST_LOCK_MARKER;
		}

		return result;
	});

	safeHookOptional("DialogSetStatus", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const C = CurrentCharacter;
		if (!C || !C.FocusGroup) return next(args);
		const [status] = args;
		if (
			typeof status === "string" &&
			status.startsWith("This looks like its locked by a") &&
			isDeviousLock(InventoryGet(C, C.FocusGroup.Name), C) &&
			(C.IsPlayer() || C.DOGS)
		) {
			if (C.IsPlayer()) {
				args[0] = "This looks like its locked by a devious padlock, you are totally helpless :3";
			} else {
				args[0] = `This looks like its locked by a devious padlock, ${getNickname(C)} is totally helpless :3`;
			}
		}
		return next(args);
	});

	safeHookOptional("ChatRoomSync", HookPriority.OBSERVE, (args, next) => {
		let ret: unknown;
		remoteSyncDepth++;
		try {
			ret = next(args);
		} finally {
			remoteSyncDepth--;
		}
		dogsBadgeHitboxes.clear();
		lastKnownProtectedItems.clear();
		if (Array.isArray(ChatRoomCharacter)) {
			ChatRoomCharacter.forEach((c) => {
				syncRemoteDeviousLockFlags(c);
				refreshProtectedItemsCache(c);
			});
		}
		checkDeviousPadlocks(Player, true);
		return ret;
	});

	safeHookOptional("ChatRoomCharacterItemUpdate", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		if (remoteControlIsInteracting) return next(args);
		const target = args[0] as Character | undefined;
		const groupName = args[1] as AssetGroupItemName | undefined;
		if (
			target &&
			groupName &&
			isExternalBypassContext() &&
			isGroupProtectedNow(groupName, target)
		) {
			const settings = getPadlockSettings(target, groupName);
			const currentItem = InventoryGet(target, groupName);
			const lockMissing =
				!settings ||
				!currentItem ||
				currentItem.Asset?.Name !== settings.item.name ||
				!currentItem.Property?.LockedBy;
			if (lockMissing) {
				notifyCheatBypassAttempt("item update bypass", target);
				if (target.IsPlayer()) {
					window.setTimeout(() => checkDeviousPadlocks(null, false), 0);
				} else {
					restoreProtectedSlotsOnCharacter(target);
				}
				return;
			}
		}
		const ret = next(args);
		if (target && ownershipCeremonyDepth === 0) {
			onAppearanceChange(Player, target);
		}
		return ret;
	});

	// Selectively restore ONLY protected slots on ChatRoomCharacterUpdate so unprotected slot changes still sync
	safeHookOptional("ChatRoomCharacterUpdate", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		if (remoteControlIsInteracting) return next(args);
		const target = args[0] as Character | undefined;
		if (
			target &&
			isExternalBypassContext() &&
			hasAnyProtectedSlotNow(target)
		) {
			const { tampered, unrestorable } = restoreProtectedSlotsOnCharacter(target);
			if (tampered) {
				notifyCheatBypassAttempt("character update bypass", target);
				if (unrestorable) {
					if (target.IsPlayer()) {
						window.setTimeout(() => checkDeviousPadlocks(null, false), 0);
					}
					return;
				}
			}
		}
		const ret = next(args);
		if (target?.IsPlayer() && dogsInternalActionDepth === 0 && ownershipCeremonyDepth === 0) {
			onAppearanceChange(Player, target);
		}
		return ret;
	});

	safeHookOptional("ChatRoomSyncItem", HookPriority.OBSERVE, (args, next) => {
		remoteSyncDepth++;
		try {
			next(args);
		} finally {
			remoteSyncDepth--;
		}
		const [data] = args;
		const item = data?.Item;
		const targetChar = item?.Target === Player.MemberNumber ? Player : getPlayer(item?.Target);
		if (targetChar) {
			refreshProtectedItemsCache(targetChar);
		}
		if (!targetChar?.IsPlayer()) return;
		const target1 = getPlayer(data?.Source) ?? null;
		onAppearanceChange(target1, targetChar);
	});

	safeHookOptional("ChatRoomSyncSingle", HookPriority.OBSERVE, (args, next) => {
		remoteSyncDepth++;
		try {
			next(args);
		} finally {
			remoteSyncDepth--;
		}
		const [data] = args;
		const targetChar = data?.Character?.MemberNumber === Player.MemberNumber ? Player : getPlayer(data?.Character?.MemberNumber);
		if (targetChar) {
			refreshProtectedItemsCache(targetChar);
		}
		if (!targetChar?.IsPlayer()) return;
		const target1 = getPlayer(data?.SourceMemberNumber) ?? null;
		onAppearanceChange(target1, targetChar);
	});

	safeHookOptional("ElementButton.CreateForAsset", HookPriority.OBSERVE, (args, next) => {
		args[4] ??= {};
		const asset: Asset = "Asset" in args[1] ? args[1].Asset : args[1];
		switch (asset.Name) {
			case deviousPadlock.Name:
				args[4].image = deviousPadlockImage;
				break;
		}
		return next(args);
	});

	safeHookOptional("DialogInventoryAdd", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const [C, item] = args;
		const asset = item.Asset;

		if (
			asset.Name === deviousPadlock.Name &&
			!C.IsPlayer() &&
			!C.DOGS
		) return;
		return next(args);
	});

	interface DeviousInventoryIcon {
		name: string;
		iconSrc: string;
		tooltipText: string;
	}

	safeHookOptional("DialogGetLockIcon", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const item: Item = args[0];
		if (InventoryItemHasEffect(item, "Lock")) {
			if (isDeviousLock(item, CurrentCharacter)) {
				if (CurrentCharacter !== null && !CurrentCharacter.IsPlayer() && !CurrentCharacter.DOGS) {
					return next(args);
				}
				const icon: DeviousInventoryIcon = {
					name: deviousPadlock.Name,
					iconSrc: deviousPadlockImage,
					tooltipText: "Locked with Devious Padlock from DOGS mod"
				};
				return [icon] as unknown as InventoryIcon[];
			}
		}
		return next(args);
	});

	safeHookOptional("InventoryIsPermissionBlocked", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const [C, AssetName, AssetGroup] = args;
		if (AssetName === deviousPadlock.Name) return !canPutDeviousPadlock(AssetGroup as AssetGroupItemName, Player, C);
		return next(args);
	});

	safeHookOptional("InventoryTogglePermission", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const item: Item = args[0];
		if (item.Asset.Name === deviousPadlock.Name) return undefined as never;
		return next(args);
	});

	safeHookOptional("DrawPreviewIcons", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const icons = args[0];
		if (CommonIsArray(icons)) args[0] = icons.map((i: InventoryIcon | DeviousInventoryIcon) => typeof i === "string" ? i : i.name as InventoryIcon);
		return next(args);
	});

	safeHookOptional("DrawImageResize", HookPriority.ADD_BEHAVIOR, (args, next) => {
		if (args[0] === `Assets/Female3DCG/ItemMisc/Preview/${deviousPadlock.Name}.png`) {
			args[0] = deviousPadlockImage;
		}
		return next(args);
	});

	safeHookOptional("DialogExtendItem", HookPriority.ADD_BEHAVIOR, (args, next) => {
		const [, sourceItem] = args;
		const target = CurrentCharacter;
		if (isDeviousLock(sourceItem, target) && (!target || target.IsPlayer() || target.DOGS)) {
			inspectDeviousPadlock();
			return;
		}
		return next(args);
	});

	// Intercept chat commands early (before cheat mods hooking ChatRoomSendChat or CommandExecute can fire)
	safeHookOptional("ChatRoomSendChat", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		const inputEl = document.getElementById("InputChat") as HTMLInputElement | HTMLTextAreaElement | null;
		if (inputEl && checkAndBlockCheatCommand(inputEl.value)) {
			inputEl.value = "";
			return;
		}
		return next(args);
	});

	safeHookOptional("CommandExecute", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		if (checkAndBlockCheatCommand(args[0])) {
			return true;
		}
		return next(args);
	});

	// Intercept outgoing ServerSend packets to:
	// 1) Block direct mod bypasses (e.g. BCC sending ChatRoomLeave / ChatRoomCharacterItemUpdate / ChatRoomCharacterUpdate directly)
	// 2) Replace DeviousPadlock asset references in chat actions with plain text for non-DOGS players
	safeHookOptional("ServerSend", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		try {
			const [command, data] = args as [string, unknown];

			if (isExternalBypassContext() && command === "ChatRoomLeave") {
				const chatRoomCanLeaveFn = (window as unknown as { ChatRoomCanLeave?: () => boolean }).ChatRoomCanLeave;
				if (
					ServerPlayerIsInChatRoom() &&
					!isLegitLeashLeaveAllowed() &&
					(hasPreventCheatButtonsActive(Player) || hasPreventCheatCommandsActive(Player)) &&
					typeof chatRoomCanLeaveFn === "function" &&
					!chatRoomCanLeaveFn()
				) {
					notifyCheatBypassAttempt("force-leave packet", Player);
					return;
				}
			}

			if (isExternalBypassContext() && CommonIsObject(data)) {
				const payload = data as Record<string, unknown>;

				if (command === "ChatRoomCharacterItemUpdate") {
					const targetNum = typeof payload.Target === "number" ? payload.Target : undefined;
					const groupName = payload.Group as AssetGroupItemName | undefined;
					const target = targetNum === Player.MemberNumber ? Player : (targetNum !== undefined ? getPlayer(targetNum) : null);
					if (target && groupName && isGroupProtectedNow(groupName, target)) {
						const settings = getPadlockSettings(target, groupName);
						const prop = payload.Property as ItemPropertiesMinimized | undefined;
						const lockMissing =
							!settings ||
							payload.Name !== settings.item.name ||
							!prop?.LockedBy;
						if (lockMissing) {
							notifyCheatBypassAttempt("direct item packet bypass", target);
							if (target.IsPlayer()) {
								window.setTimeout(() => checkDeviousPadlocks(null, false), 0);
							} else {
								restoreProtectedSlotsOnCharacter(target);
							}
							return;
						}
					}
				} else if (command === "ChatRoomCharacterUpdate" && Array.isArray(payload.Appearance)) {
					const target = resolveCharacterFromUpdatePayload(payload);
					if (
						target &&
						hasAnyProtectedSlotNow(target)
					) {
						const { tampered, unrestorable } = sanitizeBundleForProtectedSlots(
							target,
							payload.Appearance as Array<{ Group?: string; Name?: string; Property?: ItemPropertiesMinimized }>
						);
						if (tampered) {
							notifyCheatBypassAttempt("direct character packet bypass", target);
							if (target.IsPlayer()) {
								window.setTimeout(() => checkDeviousPadlocks(null, false), 0);
							}
							if (unrestorable) return;
						}
					}
				}
			}

			if (
				command === "ChatRoomChat" &&
				CommonIsObject(data) &&
				Array.isArray((data as { Dictionary?: unknown }).Dictionary)
			) {
				const chatData = data as Record<string, unknown> & { Dictionary: unknown[] };
				let modified = false;
				const nextDictionary = chatData.Dictionary.map((entry) => {
					if (
						CommonIsObject(entry) &&
						(entry as Record<string, unknown>).AssetName === deviousPadlock.Name &&
						typeof (entry as Record<string, unknown>).Tag === "string"
					) {
						modified = true;
						return {
							Tag: (entry as Record<string, unknown>).Tag,
							Text: "devious padlock"
						};
					}
					return entry;
				});
				if (modified) {
					(args as unknown[])[1] = {
						...chatData,
						Dictionary: nextDictionary
					};
				}
			}
		} catch (error) {
			logger.warn("Failed to rewrite DeviousPadlock chat action:", error);
		}
		return next(args);
	});

	// Draw the subtle golden DOGS indicator icon above DOGS users in chat rooms
	// BC R105+ / R134 uses ChatRoomCharacterViewDrawOverlay; keep fallbacks for other BC versions
	installDogsBadgeTapTracker();

	const tryDrawFromOverlayArgs = (args: unknown[], isPrimary: boolean) => {
		const [C, CharX, CharY, Zoom] = args as [Character, number, number, number];
		if (
			C &&
			typeof C === "object" &&
			typeof C.IsPlayer === "function" &&
			typeof CharX === "number" &&
			typeof CharY === "number" &&
			typeof Zoom === "number"
		) {
			if (isPrimary) handledByPrimaryOverlayHook = true;
			drawDogsRoomIndicator(C, CharX, CharY, Zoom);
		}
	};

	safeHookOptional("ChatRoomCharacterViewDrawOverlay", HookPriority.OBSERVE, (args, next) => {
		const ret = next(args);
		tryDrawFromOverlayArgs(args, true);
		return ret;
	});

	safeHookOptional("ChatRoomDrawCharacterStatusIcons", HookPriority.OBSERVE, (args, next) => {
		const ret = next(args);
		if (!handledByPrimaryOverlayHook) {
			tryDrawFromOverlayArgs(args, false);
		}
		return ret;
	});

	safeHookOptional("ChatRoomDrawCharacterOverlay", HookPriority.OBSERVE, (args, next) => {
		const ret = next(args);
		if (!handledByPrimaryOverlayHook) {
			tryDrawFromOverlayArgs(args, false);
		}
		return ret;
	});

	safeHookOptional("TextLoad", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		if ((CurrentScreen as string) === "InspectDeviousPadlock") {
			return undefined as never;
		}
		return next(args);
	});
}
