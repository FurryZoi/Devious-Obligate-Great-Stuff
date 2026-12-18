import {
	applyReceivedLockFlags,
	buildPublicSyncStorage,
	ModStorage,
	modStorage,
	sanitizeIncomingModStorage,
	sanitizePlainText
} from "./storage";
import {
	applyRemoteControlAppearanceUpdate,
	isImmersiveModeEnabled,
	mapPutMinimumRoleToRemoteRole
} from "./deviousPadlock";
import { getNickname } from "zois-core";
import { HookPriority } from "zois-core/patching";
import { safeHookOptional } from "./safeHook";
import { messagesManager } from "zois-core/messaging";
import { toastsManager } from "zois-core/toasts";
import { logger } from "zois-core/logging";
import { smartGetItemName } from "zois-core/wardrobe";

export let remoteControlIsInteracting: boolean = false;
let remoteControlTargetMemberNumber: number | null = null;
let remoteControlTargetOnlineId: string | null = null;
let remoteControlSandboxCharacter: Character | null = null;
const remoteControlNewDeviousPadlockGroups = new Set<AssetGroupItemName>();

export const getRemoteControlTargetMemberNumber = (): number | null => remoteControlTargetMemberNumber;

export const markRemoteControlDeviousPadlock = (groupName: AssetGroupItemName): void => {
	remoteControlNewDeviousPadlockGroups.add(groupName);
};

export const unmarkRemoteControlDeviousPadlock = (groupName: AssetGroupItemName): void => {
	remoteControlNewDeviousPadlockGroups.delete(groupName);
};

export const setRemoteControlIsInteracting = (value: boolean) => {
	remoteControlIsInteracting = value;
	if (!value) {
		remoteControlTargetMemberNumber = null;
		remoteControlTargetOnlineId = null;
		remoteControlNewDeviousPadlockGroups.clear();
		if (remoteControlSandboxCharacter) {
			try {
				if (typeof CharacterDelete === "function") {
					CharacterDelete(remoteControlSandboxCharacter);
				}
			} catch {
				// Ignore cleanup errors if CharacterDelete is unavailable
			}
			remoteControlSandboxCharacter = null;
		}
	}
};
export const remoteControlControllers: number[] = [];

// Prevents duplicate remoteControlUpdate requests if the user double-clicks Back/Exit
let isSendingRemoteControlUpdate: boolean = false;

export enum RemoteConnectMinimumRole {
	FRIEND = 0,
	WHITELIST = 1,
	LOVER = 2,
	OWNER = 3
}

interface RemoteItemSnapshot {
	assetName: string;
	displayName: string;
	signature: string;
}

function snapshotItemSlots(character: Character): Map<string, RemoteItemSnapshot> {
	const map = new Map<string, RemoteItemSnapshot>();
	if (!character || !Array.isArray(character.Appearance)) return map;
	for (const item of character.Appearance) {
		const group = item?.Asset?.Group;
		if (!group || !group.IsItem()) continue;
		map.set(group.Name, {
			assetName: item.Asset.Name,
			displayName: smartGetItemName(item),
			signature: JSON.stringify({
				name: item.Asset.Name,
				color: item.Color ?? null,
				property: ItemPropertiesCompress(item) ?? null,
				craft: item.Craft ?? null
			})
		});
	}
	return map;
}

function formatItemSummaryList(names: string[], maxItems = 4): string {
	if (names.length <= maxItems) return names.join(", ");
	return `${names.slice(0, maxItems).join(", ")} (+${names.length - maxItems} more)`;
}

function buildRemoteChangeSummary(
	beforeItems: Map<string, RemoteItemSnapshot>,
	afterItems: Map<string, RemoteItemSnapshot>
): string {
	const added: string[] = [];
	const removed: string[] = [];
	const changed: string[] = [];

	for (const [groupName, after] of afterItems.entries()) {
		const before = beforeItems.get(groupName);
		if (!before) {
			added.push(after.displayName);
		} else if (before.assetName !== after.assetName) {
			changed.push(after.displayName);
		} else if (before.signature !== after.signature) {
			changed.push(after.displayName);
		}
	}

	for (const [groupName, before] of beforeItems.entries()) {
		if (!afterItems.has(groupName)) {
			removed.push(before.displayName);
		}
	}

	const parts: string[] = [];
	if (added.length > 0) parts.push(`added ${formatItemSummaryList(added)}`);
	if (removed.length > 0) parts.push(`removed ${formatItemSummaryList(removed)}`);
	if (changed.length > 0) parts.push(`changed ${formatItemSummaryList(changed)}`);
	return parts.join("; ");
}

/**
 * Checks whether the given member number is allowed to connect via DOGS Remote Control.
 */
export function hasPermissionForRemoteControl(targetId: number): boolean {
	const immersive = isImmersiveModeEnabled();
	if (!immersive && !modStorage.remoteControl.state) return false;
	const effectiveRole = immersive
		? mapPutMinimumRoleToRemoteRole(modStorage.deviousPadlock?.putMinimumRole)
		: modStorage.remoteControl.connectMinimumRole;
	if (effectiveRole === RemoteConnectMinimumRole.WHITELIST) {
		return (
			Player.IsLoverOfMemberNumber(targetId) ||
			Player.IsOwnedByMemberNumber(targetId) ||
			Player.WhiteList.includes(targetId)
		);
	}
	if (effectiveRole === RemoteConnectMinimumRole.LOVER) {
		return (
			Player.IsLoverOfMemberNumber(targetId) ||
			Player.IsOwnedByMemberNumber(targetId)
		);
	}
	if (effectiveRole === RemoteConnectMinimumRole.OWNER) {
		return Player.IsOwnedByMemberNumber(targetId);
	}
	return (
		Player.FriendList.includes(targetId) ||
		Player.WhiteList.includes(targetId) ||
		Player.IsLoverOfMemberNumber(targetId) ||
		Player.IsOwnedByMemberNumber(targetId)
	);
}

/**
 * Resolves a guaranteed non-empty online ID string for CharacterLoadOnline,
 * because Player.OnlineID is undefined in modern Bondage Club versions (e.g. R134).
 */
function resolveSafeOnlineId(memberNumber: number, preferredId?: unknown): string {
	if (typeof preferredId === "string" && preferredId.trim() !== "") {
		return preferredId;
	}
	if (typeof preferredId === "number" && Number.isFinite(preferredId)) {
		return String(preferredId);
	}
	if (Array.isArray(ChatRoomCharacter)) {
		const roomChar = ChatRoomCharacter.find((ch) => ch.MemberNumber === memberNumber);
		if (roomChar && typeof roomChar.OnlineID === "string" && roomChar.OnlineID.trim() !== "") {
			return roomChar.OnlineID;
		}
	}
	return `DOGS_RC_${memberNumber}`;
}

/**
 * Safely renders a local Remote Control chat notification using DOM nodes and textContent
 * so untrusted player nicknames or crafted item names can never be parsed as HTML.
 */
function sendSafeRemoteControlLocalNotice(
	senderName: unknown,
	senderNumber: number,
	suffixText: string
): void {
	const safeName =
		typeof senderName === "string" && senderName.trim() !== ""
			? senderName
			: "Unknown";
	const paragraph = document.createElement("p");
	paragraph.style.margin = "0";

	const bold = document.createElement("b");
	bold.textContent = `${safeName} (${senderNumber})`;
	paragraph.appendChild(bold);
	paragraph.appendChild(document.createTextNode(suffixText));

	messagesManager.sendLocal(paragraph);
}

export function loadRemoteControl(): void {
	messagesManager.onRequest("remoteControlConnect", (data, sender, senderName) => {
		const senderNumber = typeof sender === "number" ? sender : sender.MemberNumber!;
		if (!hasPermissionForRemoteControl(senderNumber)) {
			return {
				rejectReason: `You don't fit minimum role`
			};
		}
		if (!ServerPlayerIsInChatRoom()) {
			return {
				rejectReason: "Target player is not in chat room right now"
			};
		}
		if (!remoteControlControllers.includes(senderNumber)) {
			remoteControlControllers.push(senderNumber);
		}
		sendSafeRemoteControlLocalNotice(senderName, senderNumber, " remotely connected to you.");

		const pb = typeof ServerPackItemPermissions === "function"
			? ServerPackItemPermissions(Player.PermissionItems)
			: { BlockItems: {}, LimitedItems: {} };

		return {
			bundle: {
				ID: resolveSafeOnlineId(Player.MemberNumber, Player.OnlineID),
				Name: Player.Name,
				ActivePose: Player.ActivePose,
				ArousalSettings: Player.ArousalSettings,
				AssetFamily: Player.AssetFamily,
				BlackList: Player.BlackList,
				BlockItems: pb.BlockItems,
				Creation: Player.Creation,
				Description: Player.Description,
				Difficulty: Player.Difficulty,
				FavoriteItems: {},
				Game: {},
				Inventory: {},
				LimitedItems: pb.LimitedItems,
				ItemPermission: Player.AllowedInteractions,
				AllowedInteractions: Player.AllowedInteractions,
				Lovership: Player.Lovership,
				LabelColor: Player.LabelColor,
				MemberNumber: Player.MemberNumber,
				Nickname: Player.Nickname,
				OnlineSharedSettings: Player.OnlineSharedSettings,
				Owner: Player.Owner,
				Ownership: Player.Ownership,
				Reputation: Player.Reputation,
				Title: Player.Title,
				WhiteList: Player.WhiteList.includes(senderNumber) ? [senderNumber] : [],
				Appearance: ServerAppearanceBundle(Player.Appearance),
			} as ServerAccountDataSynced,
			dogsStorage: buildPublicSyncStorage()
		};
	});

	messagesManager.onRequest("remoteControlUpdate", (data, sender, senderName) => {
		const senderNumber = typeof sender === "number" ? sender : sender.MemberNumber!;
		if (
			!hasPermissionForRemoteControl(senderNumber) ||
			!remoteControlControllers.includes(senderNumber) ||
			!data?.bundle
		) {
			return {
				wasChanged: false
			};
		}

		const beforeFullBundle = JSON.stringify(ServerAppearanceBundle(Player.Appearance));
		const beforeItems = snapshotItemSlots(Player);
		const newDeviousPadlockGroups = Array.isArray(data.newDeviousPadlockGroups)
			? (data.newDeviousPadlockGroups.filter((g: unknown): g is AssetGroupItemName => typeof g === "string"))
			: [];

		applyRemoteControlAppearanceUpdate(senderNumber, data.bundle, newDeviousPadlockGroups);

		const afterFullBundle = JSON.stringify(ServerAppearanceBundle(Player.Appearance));
		const afterItems = snapshotItemSlots(Player);
		const summary = buildRemoteChangeSummary(beforeItems, afterItems);
		const appearanceActuallyChanged = beforeFullBundle !== afterFullBundle;
		const shouldNotifyOthers = isImmersiveModeEnabled() || (modStorage.remoteControl.notifyOthers ?? true);

		if (appearanceActuallyChanged) {
			if (summary) {
				sendSafeRemoteControlLocalNotice(
					senderName,
					senderNumber,
					` remotely updated your appearance (${summary}).`
				);
				if (shouldNotifyOthers) {
					messagesManager.sendAction(`${getNickname(Player)}'s appearance was remotely changed (${summary})`);
				}
			} else {
				sendSafeRemoteControlLocalNotice(
					senderName,
					senderNumber,
					" remotely changed your appearance."
				);
				if (shouldNotifyOthers) {
					messagesManager.sendAction(`${getNickname(Player)}'s appearance was remotely changed`);
				}
			}
		}

		const controllerIndex = remoteControlControllers.indexOf(senderNumber);
		if (controllerIndex !== -1) {
			remoteControlControllers.splice(controllerIndex, 1);
		}
		return {
			wasChanged: true
		};
	});

	// Suppress local-room BC action/item packets for the remotely controlled character while /connect is open,
	// so item change messages do not leak into the controller's own chatroom.
	safeHookOptional("ServerSend", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
		if (remoteControlIsInteracting && remoteControlTargetMemberNumber !== null) {
			const [command, data] = args as [string, unknown];
			if (CommonIsObject(data)) {
				const payload = data as Record<string, unknown>;
				if (command === "ChatRoomCharacterItemUpdate" && payload.Target === remoteControlTargetMemberNumber) {
					return;
				}
				if (
					command === "ChatRoomCharacterUpdate" &&
					(
						payload.MemberNumber === remoteControlTargetMemberNumber ||
						(remoteControlTargetOnlineId !== null && payload.ID === remoteControlTargetOnlineId)
					)
				) {
					return;
				}
				if (command === "ChatRoomChat" && (payload.Type === "Action" || payload.Type === "Activity")) {
					const dict = Array.isArray(payload.Dictionary) ? payload.Dictionary : [];
					const mentionsRemoteTarget = dict.some((entry) => {
						if (!CommonIsObject(entry)) return false;
						const rec = entry as Record<string, unknown>;
						return (
							rec.MemberNumber === remoteControlTargetMemberNumber ||
							rec.TargetCharacter === remoteControlTargetMemberNumber ||
							rec.DestinationCharacter === remoteControlTargetMemberNumber
						);
					});
					const mentionsSelfAsTarget = dict.some((entry) => {
						if (!CommonIsObject(entry)) return false;
						const rec = entry as Record<string, unknown>;
						return (
							rec.TargetCharacter === Player.MemberNumber ||
							rec.DestinationCharacter === Player.MemberNumber ||
							(
								(
									rec.Tag === "DestinationCharacter" ||
									rec.Tag === "DestinationCharacterName" ||
									rec.Tag === "TargetCharacter" ||
									rec.Tag === "TargetCharacterName"
								) &&
								rec.MemberNumber === Player.MemberNumber
							)
						);
					});
					if (
						mentionsRemoteTarget ||
						(CurrentCharacter?.MemberNumber === remoteControlTargetMemberNumber && !mentionsSelfAsTarget)
					) {
						return;
					}
				}
			}
		}
		return next(args);
	});

	safeHookOptional("DialogMenuButtonBuild", HookPriority.ADD_BEHAVIOR, (args, next) => {
		next(args);
		if (remoteControlIsInteracting && Array.isArray(DialogMenuButton)) {
			DialogMenuButton = DialogMenuButton.filter((btn) => btn !== "Activity");
		}
	});

	safeHookOptional("DialogLeave", HookPriority.ADD_BEHAVIOR, (args, next) => {
		if (remoteControlIsInteracting) {
			return DialogLeaveFocusItem();
		}
		return next(args);
	});

	safeHookOptional("DialogMenuBack", HookPriority.ADD_BEHAVIOR, async (args, next) => {
		const C = CurrentCharacter;
		if (remoteControlIsInteracting && C) {
			// If currently inside an extended item screen, only exit the item screen instead of closing remote control
			if (DialogFocusItem) {
				return next(args);
			}
			if (isSendingRemoteControlUpdate) return;
			isSendingRemoteControlUpdate = true;

			const toastId = toastsManager.spinner({
				title: "Updating appearance...",
				message: `Member number: ${C.MemberNumber}`
			});

			try {
				const response = await messagesManager.sendRequest<{
					wasChanged: boolean
				}>({
					type: "beep",
					message: "remoteControlUpdate",
					data: {
						bundle: ServerAppearanceBundle(C.Appearance),
						newDeviousPadlockGroups: [...remoteControlNewDeviousPadlockGroups]
					},
					target: C.MemberNumber!
				});

				toastsManager.removeSpinner(toastId);
				setRemoteControlIsInteracting(false);
				DialogLeave();

				if (response.isError) {
					return toastsManager.error({
						message: "Your changes weren't applied",
						duration: 5000
					});
				}

				if (response.data?.wasChanged) {
					toastsManager.success({
						message: "Your changes were applied",
						duration: 5000
					});
				} else {
					toastsManager.error({
						message: "Your changes weren't applied",
						duration: 5000
					});
				}
			} catch (error) {
				logger.error("Failed to send remoteControlUpdate:", error);
				toastsManager.removeSpinner(toastId);
				setRemoteControlIsInteracting(false);
				DialogLeave();
				toastsManager.error({
					message: "Your changes weren't applied",
					duration: 5000
				});
			} finally {
				isSendingRemoteControlUpdate = false;
			}
			return;
		}
		return next(args);
	});

	safeHookOptional("DialogDraw", HookPriority.OBSERVE, (args, next) => {
		if (!remoteControlIsInteracting || !CurrentCharacter) return next(args);
		next(args);
		const ctx = CurrentCharacter.Canvas?.getContext("2d");
		const blinkCtx = CurrentCharacter.CanvasBlink?.getContext("2d");
		if (ctx) ctx.globalAlpha = 1.0;
		if (blinkCtx) blinkCtx.globalAlpha = 1.0;
	});

	CommandCombine({
		Tag: "connect",
		Description: "Remotely connect to target player using DOGS remote control",
		Action: async (argumentsString: string, message: string, args: string[]) => {
			const targetNumber = parseInt(args[0], 10);
			if (!targetNumber) {
				const usageNotice = document.createElement("p");
				usageNotice.style.margin = "0";
				usageNotice.textContent = "Example: /connect <member number>";
				return messagesManager.sendLocal(usageNotice);
			}
			if (targetNumber === Player.MemberNumber) {
				return toastsManager.error({
					title: "Invalid target",
					message: "You cannot remotely connect to yourself.",
					duration: 4000
				});
			}

			const toastId = toastsManager.spinner({
				title: "Connecting...",
				message: `Member number: ${targetNumber}`
			});

			const response = await messagesManager.sendRequest<{
				rejectReason?: string
				bundle?: ServerAccountDataSynced
				dogsStorage?: ModStorage
			}>({
				type: "beep",
				message: "remoteControlConnect",
				target: targetNumber
			});

			toastsManager.removeSpinner(toastId);

			if (response.isError) {
				return toastsManager.error({
					title: "Connection was not established",
					message: "Something wrong happened... Maybe target player offline or not using DOGS?",
					duration: 6000
				});
			}

			if (response.data?.rejectReason) {
				const safeReason =
					sanitizePlainText(response.data.rejectReason, 200) ||
					"Connection rejected.";
				return toastsManager.error({
					title: "Connection rejected",
					message: safeReason,
					duration: 6000
				});
			}

			if (!response.data?.bundle) return;
			if (!ServerPlayerIsInChatRoom()) return;
			if (CurrentScreen !== "ChatRoom") CommonSetScreen("Online", "ChatRoom");

			try {
				// Clean up any leftover sandbox character from a previous /connect session
				if (remoteControlSandboxCharacter) {
					try {
						if (typeof CharacterDelete === "function") {
							CharacterDelete(remoteControlSandboxCharacter);
						}
					} catch {
						// Ignore cleanup errors
					}
					remoteControlSandboxCharacter = null;
				}

				const rawBundle = response.data.bundle as unknown as Record<string, unknown>;
				const sandboxOnlineId = `DOGS_RC_${targetNumber}_${Date.now()}`;
				const safeAppearance = Array.isArray(response.data.bundle.Appearance)
					? response.data.bundle.Appearance
					: [];

				// Use a completely isolated character with a unique sandbox ID instead of CharacterLoadOnline,
				// so we NEVER overwrite the real target character in ChatRoomCharacter (which stripped WCE/BCX/DOGS head icons).
				const C = CharacterCreate(
					response.data.bundle.AssetFamily ?? "Female3DCG",
					CharacterType.ONLINE,
					sandboxOnlineId
				);
				const charAny = C as unknown as Record<string, unknown>;
				C.ID = sandboxOnlineId;
				C.OnlineID = sandboxOnlineId;
				C.MemberNumber = response.data.bundle.MemberNumber ?? targetNumber;
				C.Name = response.data.bundle.Name ?? `Member ${targetNumber}`;
				C.Nickname = response.data.bundle.Nickname ?? "";
				C.Owner = response.data.bundle.Owner ?? "";
				C.Ownership = response.data.bundle.Ownership ?? null;
				C.Lovership = Array.isArray(response.data.bundle.Lovership) ? response.data.bundle.Lovership : [];
				C.WhiteList = Array.isArray(response.data.bundle.WhiteList) ? response.data.bundle.WhiteList : [];
				C.BlackList = Array.isArray(response.data.bundle.BlackList) ? response.data.bundle.BlackList : [];
				C.AllowedInteractions = response.data.bundle.AllowedInteractions ?? response.data.bundle.ItemPermission ?? 0;
				charAny.ItemPermission = response.data.bundle.ItemPermission ?? C.AllowedInteractions;
				C.OnlineSharedSettings = response.data.bundle.OnlineSharedSettings;
				C.LabelColor = response.data.bundle.LabelColor;
				C.Title = response.data.bundle.Title;
				C.Difficulty = response.data.bundle.Difficulty;
				C.ArousalSettings = response.data.bundle.ArousalSettings;
				C.Description = response.data.bundle.Description ?? "";
				C.Creation = response.data.bundle.Creation;
				C.Reputation = Array.isArray(response.data.bundle.Reputation) ? response.data.bundle.Reputation : [];
				C.ActivePose = Array.isArray(response.data.bundle.ActivePose) ? [...response.data.bundle.ActivePose] : [];
				charAny.BlockItems = rawBundle.BlockItems ?? {};
				charAny.LimitedItems = rawBundle.LimitedItems ?? {};
				charAny.FavoriteItems = {};
				charAny.Inventory = [];

				// Unpack target's item permissions into C.PermissionItems when supported by this BC version
				const unpackPermissionsFn = (window as unknown as {
					ServerUnpackItemPermissions?: (blockItems: unknown, limitedItems: unknown) => unknown
				}).ServerUnpackItemPermissions;
				if (typeof unpackPermissionsFn === "function") {
					try {
						const unpacked = unpackPermissionsFn(rawBundle.BlockItems, rawBundle.LimitedItems);
						if (CommonIsObject(unpacked)) {
							charAny.PermissionItems = unpacked;
						}
					} catch {
						// Ignore if ServerUnpackItemPermissions signature differs in a future BC version
					}
				}

				ServerAppearanceLoadFromBundle(C, C.AssetFamily, safeAppearance, targetNumber);

				// Attach the target's sanitized DOGS settings & mark existing Devious Padlocks on the sandbox character
				const sanitizedDogsStorage = sanitizeIncomingModStorage(response.data.dogsStorage);
				if (sanitizedDogsStorage) {
					C.DOGS = sanitizedDogsStorage;
					applyReceivedLockFlags(C, sanitizedDogsStorage);
				}

				// Build the character's canvas ONCE on open instead of every frame in DialogDraw
				CharacterRefresh(C, false);
				if (typeof CharacterAppearanceBuildCanvas === "function") {
					CharacterAppearanceBuildCanvas(C);
				}

				remoteControlSandboxCharacter = C;
				remoteControlTargetMemberNumber = targetNumber;
				remoteControlTargetOnlineId = sandboxOnlineId;
				remoteControlNewDeviousPadlockGroups.clear();
				setRemoteControlIsInteracting(true);
				ChatRoomFocusCharacter(C);
			} catch (error) {
				logger.error("Failed to open remote control session:", error);
				setRemoteControlIsInteracting(false);
				toastsManager.error({
					title: "Remote Control Error",
					message: "Could not load remote character appearance.",
					duration: 6000
				});
			}
		}
	});
}
