import { BaseModule, ExposePolicy, LoadingStrategy, ModuleContext, ModuleLoadingStrategy } from "zois-core/modules";
import { ModStorage, modStorage, SavedItem, syncStorage } from "./storage";
import { getText } from "zois-core/localization";
import { cloneDeep, isEqual } from "lodash-es";
import { HookPriority } from "zois-core/patching";
import deviousPadlockImage from "images/devious-padlock.png";
import { CRAFTING_PARTIAL_KEYS, DEVIOUS_PADLOCK_COOLDOWN_TIME, DEVIOUS_PADLOCK_ITEM_PROPERTIES_TO_COMPARE, DEVIOUS_PADLOCK_MAX_TRIGGER_COUNT, DEVIOUS_PADLOCK_MINIMUM_FIRST_TRIGGER_INTERVAL, KNOWN_CHEAT_COMMANDS } from "src/constants";
import { colorsEqual, getNickname, getPlayer } from "zois-core";
import { logger } from "zois-core/logging";
import { messagesManager } from "zois-core/messaging";
import { DeviousPadlockEditorSubscreen } from "subscreens/deviousPadlockEditor";
import { setSubscreen, getCurrentSubscreen } from "zois-core/ui";
import { RemoveDeviousPadlockMessageDto } from "dtos/removeDeviousPadlockMessage";
import { LinkDeviousPadlocksMessageDto } from "dtos/linkDeviousPadlocksMessage";
import { UpdateDeviousPadlockMessageDto } from "dtos/updateDeviousPadlockMessage";
import { smartGetItemName } from "zois-core/wardrobe";
import { PutDeviousPadlockMessage, PutDeviousPadlockMessageDto } from "dtos/putDeviousPadlockMessage";
import { toastsManager } from "zois-core/toasts";


export const deviousPadlockDefinition: AssetDefinition.Item = {
	Effect: [],
	Extended: true,
	IsLock: true,
	Name: "DeviousPadlock",
	Time: 10,
	Value: 70,
	Wear: false,
	RemoveTime: 1000,
	DynamicDescription(C) { return getText("common.devious_padlock") },
};

export enum BasePadlock {
	EXCLUSIVE = "ExclusivePadlock",
	LOVERS = "LoversPadlock",
	OWNER = "OwnerPadlock",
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

export interface DeviousPadlockUpdatePayload {
	baseLock?: RootDeviousPadlockSettings["baseLock"]
	minimumRole?: RootDeviousPadlockSettings["minimumRole"]
	memberNumbers?: RootDeviousPadlockSettings["memberNumbers"]
	note?: RootDeviousPadlockSettings["note"]
	preventCheatCommands?: RootDeviousPadlockSettings["preventCheatCommands"]
	selfBondage?: RootDeviousPadlockSettings["selfBondage"]
	hideUnlockTimer?: RootDeviousPadlockSettings["hideUnlockTimer"]
	unlockTimer?: {
		type: "online" | "real-time"
		duration: number
	} | null
	lockCombination?: {
		type: "pin-code" | "password"
		value: string
	} | null
	unlockCombination?: string
}

export type UnlockTimer =
	| {
		type: "online"
		unlockAtOnlineWearTime: number
	}
	| {
		type: "real-time"
		unlockAt: string
	}

export function createUnlockTimerPayload(
	type: NonNullable<DeviousPadlockUpdatePayload["unlockTimer"]>["type"],
	duration: number
): NonNullable<DeviousPadlockUpdatePayload["unlockTimer"]> {
	return {
		type,
		duration: Math.max(1, Math.ceil(duration))
	};
}

export function createUnlockTimer(type: UnlockTimer["type"], remainingSeconds: number, onlineWearTime = 0): UnlockTimer {
	const normalizedRemainingSeconds = Math.max(1, Math.ceil(remainingSeconds));
	if (type === "online") {
		return {
			type,
			unlockAtOnlineWearTime: onlineWearTime + normalizedRemainingSeconds
		};
	}
	return {
		type,
		unlockAt: new Date(Date.now() + normalizedRemainingSeconds * 1000).toISOString()
	};
}

export function getUnlockTimerRemainingSeconds(timer: UnlockTimer, onlineWearTime = 0, now = Date.now()): number {
	if (timer.type === "online") {
		return Math.max(0, Math.ceil(timer.unlockAtOnlineWearTime - onlineWearTime));
	}
	const unlockAt = Date.parse(timer.unlockAt);
	if (!Number.isFinite(unlockAt)) return 0;
	return Math.max(0, Math.ceil((unlockAt - now) / 1000));
}

export interface DeviousPadlockLogEntry {
	createdAt: string
	text: string
}

export interface BaseDeviousPadlockSettings {
	item: SavedItem
	owner: number
	createdAt: string
	// Amount of seconds
	onlineWearTime?: number
	logs?: DeviousPadlockLogEntry[]
}

export interface ReferencingDeviousPadlockSettings extends BaseDeviousPadlockSettings {
	refersTo: AssetGroupItemName
}

export interface RootDeviousPadlockSettings extends BaseDeviousPadlockSettings {
	refersTo?: never
	selfBondage?: boolean
	baseLock?: BasePadlock
	minimumRole?: KeyHolderMinimumRole
	memberNumbers?: number[]
	note?: string
	preventCheatCommands?: boolean
	hideUnlockTimer?: boolean
	unlockTimer?: UnlockTimer
	combination?: {
		type: "pin-code" | "password"
		hash: string
	}
}

export type DeviousPadlockSettings = ReferencingDeviousPadlockSettings | RootDeviousPadlockSettings;

let deviousPadlockTriggerCooldown: {
	count: number,
	firstTriggerTime: number,
	state: boolean
} = {
	count: 0,
	firstTriggerTime: Date.now(),
	state: false
};

function getSavedItemData(item: Item): SavedItem {
	return cloneDeep({
		name: item.Asset.Name,
		color: item.Color,
		craft: item.Craft,
		property: ItemPropertiesCompress(item)
	});
}

function normalizePropsForCompare(props: ItemProperties | ItemPropertiesMinimized | undefined | null): Record<string, unknown> {
	if (!CommonIsObject(props)) return {};
	const result: Record<string, unknown> = {};
	for (const key of Object.keys(props)) {
		const value = (props as any)[key];
		if (value !== undefined) {
			result[key] = value;
		}
	}
	return result;
}

export interface DeviousPadlockMeta {
	isDeviousPadlock: true
}

const ZERO = "\u200B";
const ONE = "\u200C";

function encodeDeviousPadlockMetadata(meta: DeviousPadlockMeta): string {
	const text = JSON.stringify(meta);
	const bytes = new TextEncoder().encode(text);
	let result = "";

	for (const byte of bytes) {
		for (let bit = 7; bit >= 0; bit--) {
			result += (byte >> bit) & 1 ? ONE : ZERO;
		}
	}

	return result;
}

function decodeDeviousPadlockMetadata(encoded: string): DeviousPadlockMeta | null {
	const bits = Array.from(encoded);

	if (bits.length % 8 !== 0) {
		throw new Error("Invalid encoded text length");
	}

	const bytes = new Uint8Array(bits.length / 8);

	for (let i = 0; i < bytes.length; i++) {
		let byte = 0;

		for (let bit = 0; bit < 8; bit++) {
			const char = bits[i * 8 + bit];

			if (char !== ZERO && char !== ONE) {
				throw new Error("Invalid encoded character");
			}

			byte = (byte << 1) | (char === ONE ? 1 : 0);
		}

		bytes[i] = byte;
	}

	const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	try {
		const parsed = JSON.parse(decoded);
		return parsed as DeviousPadlockMeta;
	} catch (e) {
		return null;
	}
}

function isValidUnlockTimerPayload(timer: unknown): timer is NonNullable<DeviousPadlockUpdatePayload["unlockTimer"]> {
	if (timer === null || typeof timer !== "object") return false;
	const value = timer as Record<string, unknown>;
	return (value.type === "online" || value.type === "real-time") &&
		typeof value.duration === "number" && Number.isFinite(value.duration) && value.duration > 0;
}

function isValidUnlockTimer(timer: unknown): timer is UnlockTimer {
	if (timer === null || typeof timer !== "object") return false;
	const value = timer as Record<string, unknown>;
	if (value.type === "online") {
		return typeof value.unlockAtOnlineWearTime === "number" && Number.isFinite(value.unlockAtOnlineWearTime) && value.unlockAtOnlineWearTime >= 0;
	}
	if (value.type === "real-time") {
		return typeof value.unlockAt === "string" && value.unlockAt.endsWith("Z") && Number.isFinite(Date.parse(value.unlockAt));
	}
	return false;
}

function applyProtectedProperties(
	targetProperty: ItemProperties,
	sourceProperty: ItemPropertiesMinimized | undefined
): void {
	const fromSaved: ItemProperties = {};
	if (CommonIsObject(sourceProperty)) {
		DEVIOUS_PADLOCK_ITEM_PROPERTIES_TO_COMPARE.forEach((p) => {
			if (
				Object.hasOwn(sourceProperty, p) &&
				(sourceProperty as Record<string, unknown>)[p] !== undefined
			) {
				(fromSaved as Record<string, unknown>)[p] =
					(sourceProperty as Record<string, unknown>)[p];
			}
		});
	}

	for (const p of DEVIOUS_PADLOCK_ITEM_PROPERTIES_TO_COMPARE) {
		if (Object.prototype.hasOwnProperty.call(fromSaved, p)) {
			(targetProperty as Record<string, unknown>)[p] = cloneDeep(
				(fromSaved as Record<string, unknown>)[p]
			);
		} else if (p === "TypeRecord") {
			targetProperty.TypeRecord = {};
		} else {
			delete (targetProperty as Record<string, unknown>)[p];
		}
	}
}

export async function validatePadlockSettingsUpdate(from: Character, settings: DeviousPadlockUpdatePayload, padlockGroupName: AssetGroupItemName): Promise<{
	valid: true
	data: DeviousPadlockUpdatePayload
} | {
	valid: false
}> {
	const currentPadlockSettings = deviousPadlockModule.getPadlockSettings(Player, padlockGroupName);
	if (!currentPadlockSettings) return { valid: false };
	if (typeof currentPadlockSettings.combination?.hash === "string" && typeof settings.unlockCombination === "string") {
		if (
			!deviousPadlockModule.hasKeyToPadlock(padlockGroupName, from, Player) &&
			await hashCombination(settings.unlockCombination) !== currentPadlockSettings.combination.hash
		) return { valid: false };
	} else if (!deviousPadlockModule.hasKeyToPadlock(padlockGroupName, from, Player)) {
		return { valid: false };
	}
	const data: DeviousPadlockUpdatePayload = {};
	if (settings.lockCombination !== undefined) {
		if (settings.lockCombination === null) {
			data.lockCombination = settings.lockCombination;
		} else if (
			(
				settings.lockCombination.type === "pin-code" &&
				settings.lockCombination.value.length === 6 &&
				Number.isInteger(parseInt(settings.lockCombination.value))
			) ||
			(
				settings.lockCombination.type === "password" &&
				settings.lockCombination.value.trim() !== "" &&
				settings.lockCombination.value.length <= 25
			)
		) {
			data.lockCombination = settings.lockCombination;
		}
	}
	if (settings.minimumRole !== undefined && deviousPadlockModule.canSetKeyHolderMinimumRole(from, Player, settings.minimumRole)) {
		data.minimumRole = settings.minimumRole;
	}
	if (settings.memberNumbers !== undefined) {
		data.memberNumbers = settings.memberNumbers;
	}
	if (settings.unlockTimer !== undefined) {
		if (settings.unlockTimer === null || isValidUnlockTimerPayload(settings.unlockTimer)) {
			data.unlockTimer = settings.unlockTimer;
		}
	}
	if (settings.baseLock !== undefined && deviousPadlockModule.canUseBasePadlock(from, Player, currentPadlockSettings.owner, settings.baseLock)) {
		if (
			!(settings.baseLock === BasePadlock.LOVERS && Player.IsOwnedByCharacter(from) && LogQuery("BlockLoverLockOwner", "LoverRule")) &&
			!(Player.MemberNumber === from.MemberNumber && (
				(settings.baseLock === BasePadlock.OWNER && LogQuery("BlockOwnerLockSelf", "OwnerRule")) ||
				(settings.baseLock === BasePadlock.LOVERS && LogQuery("BlockLoverLockSelf", "LoverRule"))
			))
		) data.baseLock = settings.baseLock;
	}
	if (settings.note !== undefined) data.note = settings.note;
	if (settings.preventCheatCommands !== undefined) data.preventCheatCommands = settings.preventCheatCommands;
	if (settings.hideUnlockTimer !== undefined) data.hideUnlockTimer = settings.hideUnlockTimer;
	if (settings.selfBondage === true && currentPadlockSettings.owner === from.MemberNumber) data.selfBondage = true;
	const baseLock = data.baseLock ?? currentPadlockSettings.baseLock ?? BasePadlock.EXCLUSIVE;
	if (data.baseLock !== undefined || data.minimumRole !== undefined) {
		data.minimumRole = deviousPadlockModule.getBasePadlockMinimumRole(baseLock, data.minimumRole ?? currentPadlockSettings.minimumRole);
	}
	if (baseLock !== BasePadlock.EXCLUSIVE && (data.baseLock !== undefined || settings.memberNumbers !== undefined)) {
		data.memberNumbers = [];
	}
	return { valid: true, data };
}

export async function changePadlockSettings(
	groupName: AssetGroupItemName,
	payload: DeviousPadlockUpdatePayload,
	initiator: Character = Player
): Promise<void> {
	const itemGroups = modStorage.deviousPadlock?.itemGroups;
	if (!itemGroups?.[groupName]) return;
	const rootGroupName = deviousPadlockModule.getRootPadlockGroupName(Player, groupName);
	if (!rootGroupName) return;
	const settings = itemGroups[rootGroupName];
	if (!settings || isLinkedPadlockSettings(settings)) return;
	const diffs = new Set<string>();
	if (payload.unlockTimer !== undefined) {
		if (payload.unlockTimer === null) {
			delete settings.unlockTimer;
			diffs.add("unlock timer");
		} else if (isValidUnlockTimerPayload(payload.unlockTimer)) {
			const timer = createUnlockTimer(
				payload.unlockTimer.type,
				payload.unlockTimer.duration,
				settings.onlineWearTime ?? 0
			);
			if (!isEqual(settings.unlockTimer, timer)) {
				settings.unlockTimer = timer;
				diffs.add("unlock timer");
			}
		}
	}
	if (payload.lockCombination !== undefined) {
		if (payload.lockCombination === null) {
			delete settings.combination;
		} else {
			settings.combination = {
				type: payload.lockCombination.type,
				hash: await hashCombination(payload.lockCombination.value)
			};
		}
		diffs.add("combination");
	}
	if (payload.baseLock !== undefined) {
		settings.baseLock = payload.baseLock;
		diffs.add("base lock");
	}
	if (payload.note !== undefined) {
		settings.note = payload.note;
		diffs.add("note");
	}
	if (payload.preventCheatCommands !== undefined) {
		settings.preventCheatCommands = payload.preventCheatCommands;
		diffs.add("prevent cheat commands option");
	}
	if (payload.hideUnlockTimer !== undefined) {
		settings.hideUnlockTimer = payload.hideUnlockTimer;
		diffs.add("hide unlock timer option");
	}
	if (payload.memberNumbers !== undefined) {
		settings.memberNumbers = payload.memberNumbers;
		diffs.add("member numbers");
	}
	if (payload.minimumRole !== undefined) {
		settings.minimumRole = payload.minimumRole;
		diffs.add("minimum role");
	}
	if (payload.baseLock !== undefined) {
		let shouldPushChatRoomUpdate = false;
		for (const linkedGroupName of deviousPadlockModule.getLinkedItemGroupNames(Player, rootGroupName)) {
			if (applyEffectiveBaseLockToPadlock(linkedGroupName)) shouldPushChatRoomUpdate = true;
		}
		if (shouldPushChatRoomUpdate && ServerPlayerIsInChatRoom()) ChatRoomCharacterUpdate(Player);
	}
	if (diffs.size > 0) {
		addLog(groupName, `${CharacterNickname(initiator)} (${initiator.MemberNumber ?? -1}) changed following settings: ${Array.from(diffs).join(", ")}`);
	}
	if (payload.selfBondage !== undefined) {
		settings.selfBondage = payload.selfBondage;
		addLog(groupName, `${CharacterNickname(initiator)} (${initiator.MemberNumber ?? -1}) "accidentally" lost padlock key. Poor soul ~`)
	}
	syncStorage();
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
	const isLegacyPadlockState = Object.values(BasePadlock).includes(item.Property?.LockedBy as BasePadlock);
	if (!deviousPadlockModule.hasPadlock(Player, groupName) && !isLegacyPadlockState) return false;
	const padlockSettings = deviousPadlockModule.getPadlockSettings(Player, groupName);
	if (!padlockSettings) return false;
	item.Property ??= {};
	item.Property.IsDeviousLock = true;
	const baseLock = padlockSettings.baseLock ?? BasePadlock.EXCLUSIVE;
	let changed = false;
	if (item.Property.LockedBy !== baseLock) {
		item.Property.LockedBy = baseLock;
		changed = true;
	}
	if (item.Property.LockMemberNumber !== padlockSettings.owner) {
		item.Property.LockMemberNumber = padlockSettings.owner;
		changed = true;
	}
	if (changed) {
		const sanitized = ValidationSanitizeLock(Player, item);
		if (sanitized) {
			logger.warn("Sanitized lock properties when applying BaseLock");
		}
		modStorage.deviousPadlock ??= {};
		modStorage.deviousPadlock.itemGroups ??= {};
		if (modStorage.deviousPadlock.itemGroups[groupName]) modStorage.deviousPadlock.itemGroups[groupName].item = getSavedItemData(item);
	}
	return changed;
}


function isLinkedPadlockSettings(settings: DeviousPadlockSettings): settings is ReferencingDeviousPadlockSettings {
	return typeof settings.refersTo === "string";
}

function resolveRootPadlockGroupName(
	itemGroups: Partial<Record<AssetGroupItemName, DeviousPadlockSettings>>,
	groupName: AssetGroupItemName
): AssetGroupItemName | null {
	const visited = new Set<AssetGroupItemName>();
	let currentGroupName = groupName;
	while (true) {
		if (visited.has(currentGroupName)) return null;
		visited.add(currentGroupName);
		const settings = itemGroups[currentGroupName];
		if (!settings) return null;
		if (!isLinkedPadlockSettings(settings)) return currentGroupName;
		currentGroupName = settings.refersTo;
	}
}

function getLinkedPadlockGroupNames(
	itemGroups: Partial<Record<AssetGroupItemName, DeviousPadlockSettings>>,
	rootGroupName: AssetGroupItemName
): AssetGroupItemName[] {
	return (Object.keys(itemGroups) as AssetGroupItemName[]).filter((group) => {
		return resolveRootPadlockGroupName(itemGroups, group) === rootGroupName;
	});
}

export function linkPadlockItemGroups(
	sourceGroupName: AssetGroupItemName,
	targetGroupNames: AssetGroupItemName[]
): AssetGroupItemName[] {
	const itemGroups = modStorage.deviousPadlock?.itemGroups;
	if (!itemGroups) return [];
	const rootGroupName = resolveRootPadlockGroupName(itemGroups, sourceGroupName);
	if (!rootGroupName) return [];
	const rootSettings = itemGroups[rootGroupName];
	if (!rootSettings || isLinkedPadlockSettings(rootSettings)) return [];
	const linkedGroupNames: AssetGroupItemName[] = [];
	let shouldPushChatRoomUpdate = false;

	for (const groupName of [...new Set(targetGroupNames)]) {
		if (groupName === rootGroupName) continue;
		const targetSettings = itemGroups[groupName];
		if (!targetSettings || resolveRootPadlockGroupName(itemGroups, groupName) === rootGroupName) continue;

		const itemSettings = {
			item: targetSettings.item,
			owner: targetSettings.owner,
			createdAt: targetSettings.createdAt,
			onlineWearTime: targetSettings.onlineWearTime ?? 0,
			...(targetSettings.logs ? { logs: targetSettings.logs } : {})
		};

		removePadlockFromStorage(groupName, false);
		itemGroups[groupName] = {
			...itemSettings,
			refersTo: rootGroupName
		};
		linkedGroupNames.push(groupName);
		if (applyEffectiveBaseLockToPadlock(groupName)) shouldPushChatRoomUpdate = true;
	}

	if (shouldPushChatRoomUpdate && ServerPlayerIsInChatRoom()) ChatRoomCharacterUpdate(Player);
	if (linkedGroupNames.length > 0) syncStorage();
	return linkedGroupNames;
}

export function removePadlockFromStorage(groupName: AssetGroupItemName, push = true): void {
	const itemGroups = modStorage.deviousPadlock?.itemGroups;
	const currentSettings = itemGroups?.[groupName];
	if (!itemGroups || !currentSettings) return;

	if (isLinkedPadlockSettings(currentSettings)) {
		delete itemGroups[groupName];
	} else {
		const linkedGroupNames = getLinkedPadlockGroupNames(itemGroups, groupName)
			.filter((linkedGroupName) => linkedGroupName !== groupName);

		if (linkedGroupNames.length > 0) {
			const promotedGroupName = linkedGroupNames[0];
			const promotedSettings = itemGroups[promotedGroupName];
			if (promotedSettings && isLinkedPadlockSettings(promotedSettings)) {
				const sharedSettings = { ...currentSettings } as Record<string, unknown>;
				delete sharedSettings.item;
				delete sharedSettings.owner;
				delete sharedSettings.createdAt;
				delete sharedSettings.onlineWearTime;
				delete sharedSettings.logs;
				delete sharedSettings.linkedWith;

				if (currentSettings.unlockTimer) {
					const remainingSeconds = getUnlockTimerRemainingSeconds(
						currentSettings.unlockTimer,
						currentSettings.onlineWearTime ?? 0
					);
					sharedSettings.unlockTimer = createUnlockTimer(
						currentSettings.unlockTimer.type,
						remainingSeconds,
						promotedSettings.onlineWearTime ?? 0
					);
				}

				itemGroups[promotedGroupName] = {
					...(sharedSettings as Omit<RootDeviousPadlockSettings, keyof BaseDeviousPadlockSettings | "linkedWith">),
					item: promotedSettings.item,
					owner: promotedSettings.owner,
					createdAt: promotedSettings.createdAt,
					onlineWearTime: promotedSettings.onlineWearTime ?? 0,
					...(promotedSettings.logs ? { logs: promotedSettings.logs } : {})
				};

				for (const linkedGroupName of linkedGroupNames.slice(1)) {
					const linkedSettings = itemGroups[linkedGroupName];
					if (!linkedSettings || !isLinkedPadlockSettings(linkedSettings)) continue;
					linkedSettings.refersTo = promotedGroupName;
				}
			}
		}

		delete itemGroups[groupName];
	}

	if (push) syncStorage();
}

export function removeLinkedPadlockGroupFromStorage(groupName: AssetGroupItemName, push = true): AssetGroupItemName[] {
	const itemGroups = modStorage.deviousPadlock?.itemGroups;
	if (!itemGroups?.[groupName]) return [];
	const rootGroupName = resolveRootPadlockGroupName(itemGroups, groupName) ?? groupName;
	const linkedGroupNames = getLinkedPadlockGroupNames(itemGroups, rootGroupName);
	for (const linkedGroupName of linkedGroupNames) delete itemGroups[linkedGroupName];
	if (push) syncStorage();
	return linkedGroupNames;
}

export function registerPadlockInStorage(group: AssetGroupItemName, ownerId: number): void {
	const currentItem = InventoryGet(Player, group);
	if (!currentItem) return;
	const lockDef: RootDeviousPadlockSettings = {
		item: getSavedItemData(currentItem),
		owner: ownerId,
		createdAt: new Date().toISOString()
	};
	const lockedBy = currentItem?.Property?.LockedBy;
	if (lockedBy && lockedBy !== BasePadlock.EXCLUSIVE && Object.values(BasePadlock).includes(lockedBy as BasePadlock)) {
		lockDef.baseLock = lockedBy as BasePadlock;
		lockDef.minimumRole = deviousPadlockModule.getBasePadlockMinimumRole(lockDef.baseLock);
	}
	currentItem.Property ??= {};
	currentItem.Property.IsDeviousLock = true;
	modStorage.deviousPadlock ??= {};
	modStorage.deviousPadlock.itemGroups ??= {};
	modStorage.deviousPadlock.itemGroups[group] = lockDef;
}

export function addLog(groupName: AssetGroupItemName, message: string): DeviousPadlockLogEntry | null {
	const rootGroupName = deviousPadlockModule.getRootPadlockGroupName(Player, groupName);
	if (rootGroupName === null) return null;
	const padlockSettings = modStorage.deviousPadlock?.itemGroups?.[rootGroupName];
	if (padlockSettings === undefined) return null;
	padlockSettings.logs ??= [];
	const logEntry: DeviousPadlockLogEntry = {
		createdAt: new Date().toISOString(),
		text: message
	};
	padlockSettings.logs.push(logEntry);
	return logEntry;
}


@LoadingStrategy(ModuleLoadingStrategy.AFTER_LOGIN)
export class DeviousPadlockModule extends BaseModule {
	private unloadCallbacks: (() => void)[] = [];
	private onlineWearTimeInterval: number | null = null;
	private onlineWearTimeSyncInterval: number | null = null;
	private beforeUnloadListener: (() => void) | null = null;

	private checkUnlockTimers(): void {
		const itemGroups = modStorage.deviousPadlock?.itemGroups;
		if (!itemGroups) return;
		const unlockedItems: string[] = [];

		for (const [group, storedSettings] of Object.entries(itemGroups)) {
			const groupName = group as AssetGroupItemName;
			if (!storedSettings || isLinkedPadlockSettings(storedSettings) || !isValidUnlockTimer(storedSettings.unlockTimer)) continue;
			const linkedGroupNames = getLinkedPadlockGroupNames(itemGroups, groupName);
			const baseLock = storedSettings.baseLock ?? BasePadlock.EXCLUSIVE;
			const hasWornPadlock = linkedGroupNames.some((linkedGroupName) => {
				const item = InventoryGet(Player, linkedGroupName);
				return !!item && this.hasPadlock(Player, linkedGroupName) && item.Property?.LockedBy === baseLock;
			});
			if (!hasWornPadlock) continue;
			if (getUnlockTimerRemainingSeconds(storedSettings.unlockTimer, storedSettings.onlineWearTime ?? 0) > 0) continue;
			const unlockedGroupNames = removeLinkedPadlockGroupFromStorage(groupName, false);
			for (const linkedGroupName of unlockedGroupNames) {
				const linkedItem = InventoryGet(Player, linkedGroupName);
				if (!linkedItem || linkedItem.Property?.LockedBy !== baseLock) continue;
				unlockedItems.push(smartGetItemName(linkedItem));
				InventoryUnlock(Player, linkedGroupName);
			}
		}

		if (unlockedItems.length === 0) return;
		if (ServerPlayerIsInChatRoom()) {
			ChatRoomCharacterUpdate(Player);
			for (const itemName of unlockedItems) {
				messagesManager.sendAction(`${getNickname(Player)}'s ${itemName} was automatically unlocked because its timer expired`);
			}
		}
		syncStorage();
	}

	public onLoad(context: ModuleContext): void {
		this.createPadlock();
		this.registerPacketListeners();

		let needsSync = false;
		let shouldPushChatRoomUpdate = false;
		Object.keys(modStorage.deviousPadlock?.itemGroups ?? {}).forEach((g) => {
			const groupName = g as AssetGroupItemName;
			const itemGroup = modStorage.deviousPadlock?.itemGroups![groupName]!;
			const padlockSettings = this.getPadlockSettings(Player, groupName);
			if (!padlockSettings) return;
			const baseLock = padlockSettings.baseLock;
			if (
				baseLock === BasePadlock.LOVERS &&
				Player.Lovership.length === 0
			) {
				removePadlockFromStorage(groupName, false);
				needsSync = true;
				return;
			}
			if (
				baseLock === BasePadlock.OWNER &&
				Player.IsOwned() === false
			) {
				removePadlockFromStorage(groupName, false);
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
				removePadlockFromStorage(groupName, false);
				needsSync = true;
				return;
			};
			const changed = ValidationSanitizeProperties(Player, appearanceItem);
			if (changed) {
				modStorage.deviousPadlock ??= {};
				modStorage.deviousPadlock.itemGroups![groupName]!.item = getSavedItemData(appearanceItem);
				needsSync = true;
			}
			if (applyEffectiveBaseLockToPadlock(groupName)) {
				needsSync = true;
				shouldPushChatRoomUpdate = true;
			}
		});
		if (shouldPushChatRoomUpdate && ServerPlayerIsInChatRoom()) {
			ChatRoomCharacterUpdate(Player);
		}
		if (needsSync) {
			syncStorage();
		}
		this.trigger(Player, true);
		this.checkUnlockTimers();
		this.startOnlineWearTimeTracking();

		window.InspectDeviousPadlockBackground = "Sheet";
		window.InspectDeviousPadlockLoad = async () => {
			if (!CurrentCharacter || !CurrentCharacter.FocusGroup) return;
			setSubscreen(
				new DeviousPadlockEditorSubscreen({
					mode: "inspect-padlock",
					groupName: CurrentCharacter.FocusGroup.Name,
					targetCharacter: CurrentCharacter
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

		ServerPlayerChatRoom.register({
			screen: "InspectDeviousPadlock" as ScreenName,
			callback: () => getCurrentSubscreen() instanceof DeviousPadlockEditorSubscreen
		});


		Object.values(BasePadlock).forEach((baseLock) => {
			if (baseLock === BasePadlock.LOVERS) return;
			context.hookFunction(`InventoryItemMisc${baseLock}DrawHook`, HookPriority.ADD_BEHAVIOR, (args, next) => {
				if (!CurrentCharacter || !CurrentCharacter.FocusGroup) return next(args);
				const item = InventoryGet(CurrentCharacter, CurrentCharacter.FocusGroup.Name);
				if (item && this.hasPadlock(CurrentCharacter, CurrentCharacter.FocusGroup.Name) && (CurrentCharacter.IsPlayer() || CurrentCharacter.DOGS)) {
					inspectDeviousPadlock();
					return;
				}
				return next(args);
			});
		});

		context.hookFunction("ElementButton.CreateForAsset", HookPriority.OBSERVE, (args, next) => {
			args[4] ??= {};
			const asset: Asset = "Asset" in args[1] ? args[1].Asset : args[1];
			switch (asset.Name) {
				case deviousPadlockDefinition.Name:
					args[4].image = deviousPadlockImage;
					break;
			}
			return next(args);
		});

		context.hookFunction("DialogInventoryAdd", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const [C, item, isWorn, sortOrder] = args;
			const asset = item.Asset;

			if (
				asset.Name === deviousPadlockDefinition.Name &&
				!C.IsPlayer() &&
				!C.DOGS
			) return;
			return next(args);
		});

		interface DeviousInventoryIcon {
			name: string;
			iconSrc: string;
			tooltipText: String;
		}

		context.hookFunction("DialogGetLockIcon", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const item: Item = args[0];
			if (InventoryItemHasEffect(item, "Lock")) {
				if (CurrentCharacter && CurrentCharacter.FocusGroup && this.hasPadlock(CurrentCharacter, CurrentCharacter.FocusGroup.Name)) {
					if (CurrentCharacter !== null && !CurrentCharacter.IsPlayer() && !CurrentCharacter.DOGS) {
						return next(args);
					}
					const icon: DeviousInventoryIcon = {
						name: deviousPadlockDefinition.Name,
						iconSrc: deviousPadlockImage,
						tooltipText: `Locked with Devious Padlock from DOGS mod`
					};
					// Cursed, but we're returning our own icon data here
					return [icon] as unknown as InventoryIcon[];
				}
			}
			return next(args);
		});

		context.hookFunction("DialogSetStatus", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const C = CurrentCharacter;
			const [status] = args;
			if (
				typeof status === "string" &&
				status.startsWith("This looks like its locked by a") &&
				C &&
				C.FocusGroup &&
				this.hasPadlock(C, C.FocusGroup.Name)
			) {
				if (C.IsPlayer()) {
					args[0] = "This looks like its locked by a devious padlock, you are totally helpless :3";
				} else {
					args[0] = `This looks like its locked by a devious padlock, ${CharacterNickname(C)} is totally helpless :3`;
				}
			}
			return next(args);
		});

		context.hookFunction("InventoryIsPermissionBlocked", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const [C, AssetName, AssetGroup, AssetType] = args;
			if (AssetName === deviousPadlockDefinition.Name) return !this.canPutPadlock(AssetGroup as AssetGroupItemName, Player, C);
			return next(args);
		});

		context.hookFunction("InventoryTogglePermission", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const item: Item = args[0];
			if (item.Asset.Name === deviousPadlockDefinition.Name) return undefined as never;
			return next(args);
		});

		context.hookFunction("DialogCanUnlock", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const [target, item] = args;
			const itemGroupName = item.Asset?.Group?.Name as AssetGroupItemName;
			if (this.hasPadlock(target, itemGroupName)) {
				if (
					target.IsPlayer() &&
					!modStorage.deviousPadlock?.itemGroups?.[itemGroupName]
				) {
					registerPadlockInStorage(itemGroupName, Number(item.Property.LockMemberNumber ?? Player.MemberNumber));
				}
				return this.hasKeyToPadlock(item.Asset.Group.Name as AssetGroupItemName, Player, target);
			}
			return next(args);
		});

		context.hookFunction("InventoryUnlock", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const [target, itemOrGroupName] = args;
			const item = typeof itemOrGroupName === "string" ? InventoryGet(target, itemOrGroupName) : itemOrGroupName;
			if (item && item.Asset.Group.IsItem() && this.hasPadlock(target, item.Asset.Group.Name)) {
				delete item.Property.LockMessage;
			}
			return next(args);
		});

		context.hookFunction("DialogLockingClick", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
			const [ClickedLock, C, CurrentItem] = args;
			if (ClickedLock.Asset.Name === deviousPadlockDefinition.Name && !!CurrentItem) {
				const groupName = CurrentItem.Asset.Group.Name as AssetGroupItemName;
				if (C.IsPlayer()) {
					InventoryLock(Player, CurrentItem, BasePadlock.EXCLUSIVE, Player, false);
					CurrentItem.Property ??= {};
					CurrentItem.Property.LockMessage = encodeDeviousPadlockMetadata({ isDeviousPadlock: true });
					CharacterRefresh(Player, true, false);
					registerPadlockInStorage(groupName, Player.MemberNumber);
					ChatRoomCharacterItemUpdate(Player, groupName);
					syncStorage();
				} else {
					messagesManager.sendPacket<PutDeviousPadlockMessage>("putDeviousPadlock", {
						groupName
					});
				}
				IntroductionJobProgress("DomLock", ClickedLock.Asset.Name, true);

				// ChatRoomPublishAction calls ChatRoomCharacterItemUpdate which will prevent padlock synchronization
				const dictionary = new DictionaryBuilder()
					.sourceCharacter(Player)
					.destinationCharacter(C)
					.targetCharacter(C)
					.focusGroup(groupName)
					.asset(CurrentItem.Asset, "PrevAsset", CurrentItem.Craft && CurrentItem.Craft.Name)
					.asset(ClickedLock.Asset, "NextAsset", ClickedLock.Craft && ClickedLock.Craft.Name)
					.build();

				// @ts-expect-error Invalid type in bc-stubs
				ServerSend("ChatRoomChat", { Content: "ActionAddLock", Type: "Action", Dictionary: dictionary });
				DialogLeave();
				return;
			}
			return next(args);
		});

		context.hookFunction("ChatRoomCharacterItemUpdate", HookPriority.OBSERVE, (args, next) => {
			const ret = next(args);
			const [target] = args;
			if (!target.IsPlayer()) return ret;
			this.trigger(Player);
			return ret;
		});

		context.hookFunction("ChatRoomSyncItem", HookPriority.OBSERVE, (args, next) => {
			const ret = next(args);
			const [data] = args;
			const item = data?.Item;
			if (item.Target !== Player.MemberNumber) return ret;
			const sourceCharacter = getPlayer(data?.Source);
			if (!sourceCharacter) return ret;
			this.trigger(sourceCharacter);
			return ret;
		});

		context.hookFunction("ChatRoomSyncCharacter", HookPriority.OBSERVE, (args, next) => {
			const ret = next(args);
			const [data] = args;
			if (data.Character.MemberNumber !== Player.MemberNumber) return ret;
			const sourceCharacter = getPlayer(data.SourceMemberNumber);
			if (!sourceCharacter) return ret;
			this.trigger(sourceCharacter);
			return ret;
		});

		// Fixing Preview Screen
		context.hookFunction("DrawPreviewIcons", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const icons = args[0];
			if (CommonIsArray(icons)) args[0] = icons.map((i: InventoryIcon | DeviousInventoryIcon) => typeof i === "string" ? i : i.name as InventoryIcon);
			return next(args);
		});

		context.hookFunction("DrawImageResize", HookPriority.ADD_BEHAVIOR, (args, next) => {
			if (args[0] === `Assets/Female3DCG/ItemMisc/Preview/${deviousPadlockDefinition.Name}.png`) {
				args[0] = deviousPadlockImage;
			}
			return next(args);
		});

		context.hookFunction("DialogExtendItem", HookPriority.ADD_BEHAVIOR, (args, next) => {
			const [Item, SourceItem] = args;
			if (
				CurrentCharacter &&
				CurrentCharacter.FocusGroup &&
				this.hasPadlock(CurrentCharacter, CurrentCharacter.FocusGroup.Name) &&
				Item.Asset.IsLock
			) {
				inspectDeviousPadlock();
				return;
			}
			return next(args);
		});

		context.hookFunction("CommandExecute", HookPriority.ADD_BEHAVIOR, (args, next) => {
			if (modStorage.deviousPadlock?.itemGroups === undefined || Object.keys(modStorage.deviousPadlock.itemGroups).length === 0) return next(args);
			for (const _itemGroup in modStorage.deviousPadlock.itemGroups ?? {}) {
				const itemGroup = _itemGroup as AssetGroupItemName;
				if (this.getPadlockSettings(Player, itemGroup)?.preventCheatCommands) {
					break;
				} else {
					const len = Object.keys(modStorage.deviousPadlock.itemGroups!).length;
					if (itemGroup === Object.keys(modStorage.deviousPadlock.itemGroups!)[len - 1]) {
						return next(args);
					}
				}
			}
			const command = args[0].toLowerCase().trim();
			let prevent = false;
			KNOWN_CHEAT_COMMANDS.forEach((c) => {
				if (command?.startsWith(c)) {
					messagesManager.sendAction(
						`${getNickname(
							Player
						)} tried to use cheat command ${c}`
					);
					return prevent = true;
				}
			});
			if (prevent) return false;
			return next(args);
		});

		context.hookFunction("TextLoad", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
			if ((CurrentScreen as string) === "InspectDeviousPadlock") {
				return undefined as never;
			}
			return next(args);
		});
	}

	private getWornPadlockGroupNames(): AssetGroupItemName[] {
		const itemGroups = modStorage.deviousPadlock?.itemGroups;
		if (!itemGroups) return [];

		return Object.keys(itemGroups).filter((group) => {
			const groupName = group as AssetGroupItemName;
			const settings = this.getPadlockSettings(Player, groupName);
			const item = InventoryGet(Player, groupName);
			const baseLock = settings?.baseLock ?? BasePadlock.EXCLUSIVE;

			return !!settings && !!item &&
				this.hasPadlock(Player, groupName) &&
				item.Property?.LockedBy === baseLock;
		}) as AssetGroupItemName[];
	}

	private updateOnlineWearTime(): void {
		const itemGroups = modStorage.deviousPadlock?.itemGroups;
		if (!itemGroups) return;
		const wornGroupNames = this.getWornPadlockGroupNames();

		for (const groupName of wornGroupNames) {
			const settings = itemGroups[groupName];
			if (!settings) continue;
			settings.onlineWearTime = (settings.onlineWearTime ?? 0) + 1;
		}

		for (const character of ChatRoomCharacter) {
			if (character.DOGS === undefined) continue;
			for (const _groupName of Object.keys(character.DOGS.deviousPadlock?.itemGroups ?? {})) {
				const groupName = _groupName as AssetGroupItemName;
				const settings = character.DOGS.deviousPadlock?.itemGroups?.[groupName];
				if (!settings) continue;
				settings.onlineWearTime = (settings.onlineWearTime ?? 0) + 1;
			}
		}
	}

	private syncOnlineWearTime(): void {
		if (this.getWornPadlockGroupNames().length === 0) return;
		syncStorage();
	}

	private startOnlineWearTimeTracking(): void {
		if (this.onlineWearTimeInterval !== null) clearInterval(this.onlineWearTimeInterval);
		if (this.onlineWearTimeSyncInterval !== null) clearInterval(this.onlineWearTimeSyncInterval);
		if (this.beforeUnloadListener !== null) {
			window.removeEventListener("beforeunload", this.beforeUnloadListener);
		}

		this.onlineWearTimeInterval = window.setInterval(() => {
			this.updateOnlineWearTime();
			this.checkUnlockTimers();
		}, 1000);

		this.onlineWearTimeSyncInterval = window.setInterval(() => {
			this.syncOnlineWearTime();
		}, 5 * 60 * 1000);

		this.beforeUnloadListener = () => {
			this.syncOnlineWearTime();
		};

		window.addEventListener("beforeunload", this.beforeUnloadListener);

		this.unloadCallbacks.push(() => {
			this.syncOnlineWearTime();

			if (this.onlineWearTimeInterval !== null) {
				clearInterval(this.onlineWearTimeInterval);
				this.onlineWearTimeInterval = null;
			}

			if (this.onlineWearTimeSyncInterval !== null) {
				clearInterval(this.onlineWearTimeSyncInterval);
				this.onlineWearTimeSyncInterval = null;
			}

			if (this.beforeUnloadListener !== null) {
				window.removeEventListener("beforeunload", this.beforeUnloadListener);
				this.beforeUnloadListener = null;
			}
		});
	}

	public registerPacketListeners(): void {
		this.unloadCallbacks.push(
			messagesManager.onPacket("changeDeviousPadlockSettings", UpdateDeviousPadlockMessageDto, async (data: UpdateDeviousPadlockMessageDto, sender) => {
				const result = await validatePadlockSettingsUpdate(sender, data.settings, data.groupName);
				if (!result.valid) {
					logger.warn("Ignored invalid padlock update packet:", data);
					return;
				}
				changePadlockSettings(data.groupName, result.data, sender);
				const itemName = smartGetItemName(InventoryGet(Player, data.groupName)!);
				messagesManager.sendAction(
					`${getNickname(sender)} changed devious padlock's configurations on ${getNickname(Player)}'s ${itemName}`
				);
			}),
			messagesManager.onPacket("linkDeviousPadlocks", LinkDeviousPadlocksMessageDto, (data: LinkDeviousPadlocksMessageDto, sender) => {
				if (!this.canUsePadlockAsRootForLinking(data.sourceGroupName, sender, Player)) return;
				const groupNames = [...new Set(data.groupNames)].filter((groupName) =>
					this.canLinkPadlock(data.sourceGroupName, groupName, sender, Player)
				);
				const linkedGroupNames = linkPadlockItemGroups(data.sourceGroupName, groupNames);
				if (linkedGroupNames.length === 0) return;
				const itemNames = linkedGroupNames
					.map((groupName) => InventoryGet(Player, groupName))
					.filter((item): item is Item => !!item)
					.map((item) => smartGetItemName(item));
				messagesManager.sendAction(
					`${getNickname(sender)} linked ${itemNames.join(", ")} to ${getNickname(Player)}'s padlock settings`
				);
			}),
			messagesManager.onPacket("removeDeviousPadlock", RemoveDeviousPadlockMessageDto, async (data: RemoveDeviousPadlockMessageDto, sender) => {
				const groupName = data.groupName;
				const item = InventoryGet(Player, groupName);
				if (!item) return;

				const padlockSettings = this.getPadlockSettings(Player, groupName);
				if (padlockSettings) {
					if (
						await hashCombination(data.combination) ===
						padlockSettings.combination?.hash
					) {
						const itemName = smartGetItemName(item);
						removePadlockFromStorage(data.groupName, false);
						InventoryUnlock(Player, data.groupName);
						ChatRoomCharacterUpdate(Player);
						syncStorage();
						messagesManager.sendAction(
							`${getNickname(sender)} entered the correct combination and devious padlock was unlocked on ${getNickname(Player)}'s ${itemName}`
						);
					}
				}
			}),
			messagesManager.onPacket("putDeviousPadlock", PutDeviousPadlockMessageDto, (data: PutDeviousPadlockMessageDto, sender) => {
				if (!this.canPutPadlock(data.groupName, sender, Player) || sender.MemberNumber === undefined || deviousPadlockTriggerCooldown.state) return;
				const item = InventoryGet(Player, data.groupName);
				if (item === null) return;
				InventoryLock(Player, item, BasePadlock.EXCLUSIVE, sender, false);
				item.Property ??= {};
				item.Property.LockMessage = encodeDeviousPadlockMetadata({ isDeviousPadlock: true });
				CharacterRefresh(Player, true, false);
				registerPadlockInStorage(data.groupName, sender.MemberNumber);
				ChatRoomCharacterItemUpdate(Player, data.groupName);
				syncStorage();
			})
		)
	}

	public trigger(sourceCharacter: Character, isLogin = false) {
		let appearanceChanged = false;
		let sync = false;

		if (modStorage.deviousPadlock?.itemGroups) {
			let padlocksChangedItemNames: string[] = [];

			for (const group in modStorage.deviousPadlock.itemGroups ?? {}) {
				const groupName = group as AssetGroupItemName;
				const currentItem = InventoryGet(Player, groupName);
				const padlockSettings = this.getPadlockSettings(Player, groupName);
				if (!padlockSettings) continue;

				const savedItem = padlockSettings.item;
				const owner = padlockSettings.owner;
				const basePadlock = padlockSettings.baseLock ?? BasePadlock.EXCLUSIVE;

				const propertyMinimized = currentItem !== null ? ItemPropertiesCompress(currentItem) : {};
				const padlockSame = this.hasPadlock(Player, groupName) && currentItem?.Property?.LockedBy === basePadlock;

				const getValidProperties = (properties: ItemPropertiesMinimized | undefined) => {
					if (!CommonIsObject(properties)) return properties;
					const validProperties: ItemPropertiesMinimized = {};
					DEVIOUS_PADLOCK_ITEM_PROPERTIES_TO_COMPARE.forEach((p) => {
						if (Object.hasOwn(properties, p)) (validProperties as Record<any, any>)[p] = properties[p];
					});
					return validProperties;
				};

				let meta: DeviousPadlockMeta | null = null;

				try {
					meta = typeof currentItem?.Property.LockMessage === "string" ? decodeDeviousPadlockMetadata(currentItem.Property.LockMessage) : null;
				} catch (e) {
					logger.error("Failed to decode devious padlock metadata:", e);
				}

				const nameSame = currentItem?.Asset?.Name === savedItem.name;
				const colorSame = colorsEqual(currentItem?.Color, savedItem.color);
				const craftSame = craftsEqual(currentItem?.Craft, savedItem.craft);
				const currentValidProps = getValidProperties(propertyMinimized);
				const savedValidProps = getValidProperties(savedItem.property);
				const propsSame = isEqual(
					normalizePropsForCompare(currentValidProps),
					normalizePropsForCompare(savedValidProps)
				);
				const validMeta = meta !== null && meta.isDeviousPadlock === true;

				if (
					!nameSame ||
					!colorSame ||
					!craftSame ||
					!propsSame ||
					!padlockSame ||
					!validMeta
				) {
					if (this.hasKeyToPadlock(groupName, sourceCharacter, Player)) {
						if (!padlockSame) {
							removePadlockFromStorage(groupName, false);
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

						if (nameSame && currentItem) {
							if (savedItem.color) currentItem.Color = savedItem.color;
							if (savedItem.craft) {
								currentItem.Craft = cloneDeep(savedItem.craft);
							} else {
								delete currentItem.Craft;
							}

							currentItem.Property ??= {};

							applyProtectedProperties(currentItem.Property, savedItem.property);

							currentItem.Property.LockedBy = basePadlock;
							currentItem.Property.LockMemberNumber = owner;
							currentItem.Property.Effect ??= [];
							if (!currentItem.Property.Effect.includes("Lock")) {
								currentItem.Property.Effect.push("Lock");
							}
							currentItem.Property.Effect = [...new Set(currentItem.Property.Effect)];

							ValidationSanitizeProperties(Player, currentItem);
							ValidationSanitizeLock(Player, currentItem);

							applyProtectedProperties(currentItem.Property, savedItem.property);

							currentItem.Property.LockedBy = basePadlock;
							currentItem.Property.LockMemberNumber = owner;
							currentItem.Property.Effect ??= [];
							if (!currentItem.Property.Effect.includes("Lock")) {
								currentItem.Property.Effect.push("Lock");
							}
							currentItem.Property.Effect = [...new Set(currentItem.Property.Effect)];

							if (!validMeta) {
								if (isLogin) {
									toastsManager.warn({
										title: getText("toasts.cheating_detected"),
										message: getText("toasts.padlock_was_removed_while_mod_was_inactive"),
										duration: 8000
									});
									addLog(groupName, "The padlock was removed while the mod was inactive");
								}
								currentItem.Property.LockMessage = encodeDeviousPadlockMetadata({ isDeviousPadlock: true });
							}

							newItem = currentItem;
						} else {
							const difficulty = savedAsset.Difficulty;
							newItem = InventoryWear(Player, savedItem.name, groupName, savedItem.color, difficulty, Player.MemberNumber, savedItem.craft, false);
							if (!newItem) continue;

							newItem.Property ??= {};
							applyProtectedProperties(newItem.Property, savedItem.property);
							newItem.Property.Effect ??= [];
							if (!newItem.Property.Effect.includes("Lock")) newItem.Property.Effect.push("Lock");
							newItem.Property.Effect = [...new Set(newItem.Property.Effect)];
							newItem.Property.IsDeviousLock = true;
							if (newItem.Property.LockedBy !== basePadlock) newItem.Property.LockedBy = basePadlock;
							if (newItem.Property.LockMemberNumber !== owner) newItem.Property.LockMemberNumber = owner;

							ValidationSanitizeProperties(Player, newItem);
							ValidationSanitizeLock(Player, newItem);

							applyProtectedProperties(newItem.Property, savedItem.property);
							newItem.Property.IsDeviousLock = true;
							newItem.Property.LockedBy = basePadlock;
							newItem.Property.LockMemberNumber = owner;
							newItem.Property.Effect ??= [];
							if (!newItem.Property.Effect.includes("Lock")) newItem.Property.Effect.push("Lock");
							newItem.Property.Effect = [...new Set(newItem.Property.Effect)];

							if (isLogin) {
								toastsManager.warn({
									title: getText("toasts.cheating_detected"),
									message: getText("toasts.padlock_was_removed_while_mod_was_inactive"),
									duration: 8000
								});
								addLog(groupName, "The padlock was removed while the mod was inactive");
							}
							newItem.Property.LockMessage = encodeDeviousPadlockMetadata({ isDeviousPadlock: true });
						}

						const afterSaveData = getSavedItemData(newItem);

						modStorage.deviousPadlock.itemGroups[groupName]!.item = afterSaveData;
						if (!padlockSame) {
							padlocksChangedItemNames.push(newItem.Craft?.Name ? newItem.Craft.Name : newItem.Asset.Description);
						}

						sync = true;
					}
					appearanceChanged = true;
				}
			}

			if (ServerPlayerIsInChatRoom() && appearanceChanged) {
				if (padlocksChangedItemNames.length === 1) {
					messagesManager.sendAction(`Devious padlock appears again on ${getNickname(Player)}'s ${padlocksChangedItemNames[0]}`);
				}
				if (padlocksChangedItemNames.length > 1) {
					messagesManager.sendAction(`Devious padlock appears again on ${getNickname(Player)}'s: ${padlocksChangedItemNames.join(", ")}`);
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
							this.trigger(Player);
						}, DEVIOUS_PADLOCK_COOLDOWN_TIME);
					}
				}
			}
		}

		if (sync) {
			syncStorage();
		}

		if (appearanceChanged) {
			CharacterRefresh(Player, true);
			ChatRoomCharacterUpdate(Player);
		}
	}

	public createPadlock(): void {
		const itemMiscGroupDefinition = AssetFemale3DCG.find((group) => group.Group === "ItemMisc");
		const itemMiscGroup = AssetGroupGet("Female3DCG", "ItemMisc");

		if (!itemMiscGroup || !itemMiscGroupDefinition) {
			throw new Error("Unable to find ItemMisc asset group");
		}

		if (!AssetGet("Female3DCG", "ItemMisc", deviousPadlockDefinition.Name)) {
			AssetAdd(itemMiscGroup, deviousPadlockDefinition, AssetFemale3DCGExtended, itemMiscGroupDefinition);
		}

		InventoryAdd(Player, deviousPadlockDefinition.Name, "ItemMisc");
	}

	public hasPadlock(character: Character, groupName: AssetGroupItemName): boolean {
		if (character.IsPlayer()) return !!modStorage.deviousPadlock?.itemGroups?.[groupName];
		return !!character.DOGS?.deviousPadlock?.itemGroups?.[groupName];
	}

	public canPutPadlock(groupName: AssetGroupItemName, target1: Character, target2: Character): boolean {
		let storage: ModStorage;
		if (target2.IsPlayer()) {
			storage = modStorage;
		} else {
			if (!target2.DOGS) return false;
			storage = target2.DOGS;
		}
		if (!storage?.deviousPadlock?.state) return false;
		if (target1.MemberNumber === target2.MemberNumber) return true;
		const minimumRole = storage?.deviousPadlock?.putMinimumRole ?? PutPadlockMinimumRole.PUBLIC;
		if (minimumRole === PutPadlockMinimumRole.PUBLIC) return true;
		if (minimumRole === PutPadlockMinimumRole.FRIEND) return (
			isFriend(target1, target2) ||
			target2.HasOnWhitelist(target1) ||
			isInFamilyOfCharacter(target1, target2) || target1.IsLoverOfCharacter(target2) ||
			target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === PutPadlockMinimumRole.WHITELIST) return (
			target2.HasOnWhitelist(target1) ||
			isInFamilyOfCharacter(target1, target2) || target1.IsLoverOfCharacter(target2) ||
			target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === PutPadlockMinimumRole.LOVER) return (
			target1.IsLoverOfCharacter(target2) || target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === PutPadlockMinimumRole.OWNER) return target2.IsOwnedByCharacter(target1);
		return false;
	}

	public hasKeyToPadlock(groupName: AssetGroupItemName, target1: Character, target2: Character): boolean {
		if (!target1.CanInteract()) return false;
		if (!target2.IsPlayer() && !target2.DOGS) return false;
		const settings = this.getPadlockSettings(target2, groupName);
		if (!settings) return false;
		const owner = settings.owner;
		const minimumRole = settings.minimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
		const memberNumbers = settings.memberNumbers ?? [];
		if (
			(
				target1.MemberNumber === owner &&
				!(target1.IsPlayer() && settings.selfBondage)
			) ||
			(
				target1.MemberNumber !== undefined && memberNumbers.includes(target1.MemberNumber)
			)
		) return true;
		if (minimumRole === KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER) return target1.MemberNumber !== target2.MemberNumber;
		if (minimumRole === KeyHolderMinimumRole.FRIEND) return (
			isFriend(target1, target2) ||
			target2.HasOnWhitelist(target1) ||
			isInFamilyOfCharacter(target1, target2) || target1.IsLoverOfCharacter(target2) ||
			target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === KeyHolderMinimumRole.WHITELIST) return (
			target2.HasOnWhitelist(target1) ||
			isInFamilyOfCharacter(target1, target2) || target1.IsLoverOfCharacter(target2) ||
			target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === KeyHolderMinimumRole.FAMILY) return (
			isInFamilyOfCharacter(target1, target2) || target1.IsLoverOfCharacter(target2) ||
			target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === KeyHolderMinimumRole.LOVER) return target1.IsLoverOfCharacter(target2) || target2.IsOwnedByCharacter(target1);
		if (minimumRole === KeyHolderMinimumRole.OWNER) return target2.IsOwnedByCharacter(target1);
		return true;
	}

	private getItemGroups(target: Character): Partial<Record<AssetGroupItemName, DeviousPadlockSettings>> | undefined {
		return target.IsPlayer()
			? modStorage.deviousPadlock?.itemGroups
			: target.DOGS?.deviousPadlock?.itemGroups;
	}

	public getRootPadlockGroupName(target: Character, groupName: AssetGroupItemName): AssetGroupItemName | null {
		const itemGroups = this.getItemGroups(target);
		return itemGroups ? resolveRootPadlockGroupName(itemGroups, groupName) : null;
	}

	public getLinkedItemGroupNames(target: Character, rootGroupName: AssetGroupItemName): AssetGroupItemName[] {
		const itemGroups = this.getItemGroups(target);
		return itemGroups ? getLinkedPadlockGroupNames(itemGroups, rootGroupName) : [];
	}

	@ExposePolicy({ returnValueImmutable: true })
	public getPadlockSettings(target: Character, groupName: AssetGroupItemName): RootDeviousPadlockSettings | null {
		const itemGroups = this.getItemGroups(target);
		const settings = itemGroups?.[groupName];
		if (!itemGroups || !settings) return null;
		const rootGroupName = resolveRootPadlockGroupName(itemGroups, groupName);
		if (!rootGroupName) return null;
		const rootSettings = itemGroups[rootGroupName];
		if (!rootSettings || isLinkedPadlockSettings(rootSettings)) return null;

		const {
			item,
			owner,
			createdAt,
			onlineWearTime,
			logs,
			...linkedSettings
		} = rootSettings;

		return {
			...linkedSettings,
			item: settings.item,
			owner: settings.owner,
			createdAt: settings.createdAt,
			onlineWearTime: settings.onlineWearTime,
			logs: settings.logs
		};
	}

	public getPadlockUnlockTimerRemainingSeconds(target: Character, groupName: AssetGroupItemName, now = Date.now()): number {
		const settings = this.getPadlockSettings(target, groupName);
		if (!settings || !isValidUnlockTimer(settings.unlockTimer)) return 0;
		const rootGroupName = this.getRootPadlockGroupName(target, groupName);
		if (!rootGroupName) return 0;
		const rootSettings = this.getItemGroups(target)?.[rootGroupName];
		if (!rootSettings || isLinkedPadlockSettings(rootSettings)) return 0;
		return getUnlockTimerRemainingSeconds(settings.unlockTimer, rootSettings.onlineWearTime ?? 0, now);
	}

	public isRootPadlock(character: Character, groupName: AssetGroupItemName): boolean {
		const rootGroupName = this.getRootPadlockGroupName(character, groupName);
		return rootGroupName === groupName;
	}

	public canUsePadlockAsRootForLinking(groupName: AssetGroupItemName, sourceCharacter: Character, targetCharacter: Character): boolean {
		if (!this.isRootPadlock(targetCharacter, groupName)) return false;
		const settings = this.getPadlockSettings(targetCharacter, groupName);
		if (!settings || !this.hasKeyToPadlock(groupName, sourceCharacter, targetCharacter)) return false;
		if (settings.baseLock && !this.canUseBasePadlock(sourceCharacter, targetCharacter, settings.owner, settings.baseLock)) return false;
		if (settings.minimumRole && !this.canSetKeyHolderMinimumRole(sourceCharacter, targetCharacter, settings.minimumRole)) return false;
		return true;
	}

	public canLinkPadlock(sourceGroupName: AssetGroupItemName, targetGroupName: AssetGroupItemName, actor: Character, target: Character): boolean {
		const sourceSettings = this.getPadlockSettings(target, sourceGroupName);
		const targetSettings = this.getPadlockSettings(target, targetGroupName);
		if (!sourceSettings || !targetSettings) return false;
		const sourceRootGroupName = this.getRootPadlockGroupName(target, sourceGroupName);
		const targetRootGroupName = this.getRootPadlockGroupName(target, targetGroupName);
		if (!sourceRootGroupName || !targetRootGroupName || sourceRootGroupName === targetRootGroupName) return false;
		if (!this.hasKeyToPadlock(sourceGroupName, actor, target) || !this.hasKeyToPadlock(targetGroupName, actor, target)) return false;

		const sourceBaseLock = sourceSettings.baseLock ?? BasePadlock.EXCLUSIVE;
		const targetBaseLock = targetSettings.baseLock ?? BasePadlock.EXCLUSIVE;
		if (sourceBaseLock !== targetBaseLock && !this.canUseBasePadlock(actor, target, targetSettings.owner, sourceBaseLock)) return false;

		const sourceMinimumRole = sourceSettings.minimumRole ?? this.getBasePadlockMinimumRole(sourceBaseLock);
		const targetMinimumRole = targetSettings.minimumRole ?? this.getBasePadlockMinimumRole(targetBaseLock);
		if (sourceMinimumRole !== targetMinimumRole && !this.canSetKeyHolderMinimumRole(actor, target, sourceMinimumRole)) return false;
		return true;
	}

	public canUseBasePadlock(target1: Character, target2: Character, padlockOwner: number, baseLock: BasePadlock): boolean {
		if (target1.MemberNumber !== padlockOwner) return false;

		/*
				NOTE:
				We handle the special case of BlockLoverLockOwner on changePadlockSettings rather than here,
				both due to easier LogQuery handling and to ensure that we don't accidentally restrict owners from
				getting to the owner padlock (in the inspect subscreen) as a result of the intermediary lovers padlock
				being disabled for them, preventing back/next navigation.
	
	
				We also handle Block*LockSelf in changePadlockSettings as well, though solely for the aforementioned
				ease of handling.
			*/
		if (baseLock === BasePadlock.EXCLUSIVE) return true;
		if (baseLock === BasePadlock.LOVERS) return (
			(target1.MemberNumber === target2.MemberNumber && target2.Lovership.length > 0) ||
			target1.IsLoverOfCharacter(target2) || target2.IsOwnedByCharacter(target1)
		)
		if (baseLock === BasePadlock.OWNER) return (
			(target1.MemberNumber === target2.MemberNumber && target2.Ownership != null) ||
			target2.IsOwnedByCharacter(target1)
		)
		return false;
	}

	public getBasePadlockMinimumRole(baseLock: BasePadlock, currentMinimumRole?: KeyHolderMinimumRole): KeyHolderMinimumRole {
		if (baseLock === BasePadlock.LOVERS) {
			if (currentMinimumRole === KeyHolderMinimumRole.OWNER) return currentMinimumRole;
			return KeyHolderMinimumRole.LOVER;
		}
		if (baseLock === BasePadlock.OWNER) return KeyHolderMinimumRole.OWNER;
		// Default (includes BasePadlock.EXCLUSIVE)
		return currentMinimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
	}

	public canSetKeyHolderMinimumRole(target1: Character, target2: Character, minimumRole: KeyHolderMinimumRole): boolean {
		if (target1.MemberNumber === target2.MemberNumber) return true;
		if (minimumRole === KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER) return true;
		if (minimumRole === KeyHolderMinimumRole.FRIEND) return (
			isFriend(target1, target2) ||
			target2.HasOnWhitelist(target1) ||
			isInFamilyOfCharacter(target1, target2) || target1.IsLoverOfCharacter(target2) ||
			target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === KeyHolderMinimumRole.WHITELIST) return (
			target2.HasOnWhitelist(target1) ||
			isInFamilyOfCharacter(target1, target2) || target1.IsLoverOfCharacter(target2) ||
			target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === KeyHolderMinimumRole.FAMILY) return (
			isInFamilyOfCharacter(target1, target2) || target1.IsLoverOfCharacter(target2) ||
			target2.IsOwnedByCharacter(target1)
		);
		if (minimumRole === KeyHolderMinimumRole.LOVER) return target1.IsLoverOfCharacter(target2) || target2.IsOwnedByCharacter(target1);
		if (minimumRole === KeyHolderMinimumRole.OWNER) return target2.IsOwnedByCharacter(target1);
		return false;
	}

	public onUnload(): void {
		this.unloadCallbacks.forEach((c) => c());
		this.unloadCallbacks = [];
	}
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
	const screen = ["Character", "InspectDeviousPadlock"] as unknown as ScreenSpecifier;
	await CommonSetScreen(...screen);
	DialogLeave();
}

function isFriend(a: Character, b: Character) {
	return a.IsPlayer() && a.HasOnFriendlist(b) || b.IsPlayer() && b.HasOnFriendlist(a);
}

function isInFamilyOfCharacter(a: Character, b: Character) {
	return a.IsInFamilyOfMemberNumber(b.MemberNumber ?? -1);
}

export const deviousPadlockModule = new DeviousPadlockModule();
