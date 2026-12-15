import {
	applyReceivedLockFlags,
	buildPublicSyncStorage,
	ModStorage,
	modStorage
} from "./storage";
import {
	applyRemoteControlAppearanceUpdate,
	isImmersiveModeEnabled,
	mapPutMinimumRoleToRemoteRole
} from "./deviousPadlock";
import { getNickname } from "zois-core";
import { HookPriority } from "zois-core/mod-sdk";
import { safeHookOptional } from "./safeHook";
import { messagesManager } from "zois-core/messaging";
import { toastsManager } from "zois-core/toasts";
import { logger } from "zois-core/logging";
import { smartGetItemName } from "zois-core/wardrobe";

export let remoteControlIsInteracting: boolean = false;
let remoteControlTargetMemberNumber: number | null = null;
let remoteControlTargetOnlineId: string | null = null;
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
		messagesManager.sendLocal(`<b>${senderName} (${senderNumber})</b> remotely connected to you.`);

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
				messagesManager.sendLocal(`<b>${senderName} (${senderNumber})</b> remotely updated your appearance (${summary}).`);
				if (shouldNotifyOthers) {
					messagesManager.sendAction(`${getNickname(Player)}'s appearance was remotely changed (${summary})`);
				}
			} else {
				messagesManager.sendLocal(`<b>${senderName} (${senderNumber})</b> remotely changed your appearance.`);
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
		if (!CurrentCharacter?.Canvas?.getContext("2d") || !CurrentCharacter?.CanvasBlink?.getContext("2d")) return next(args);
		if (!remoteControlIsInteracting) return next(args);
		next(args);
		CurrentCharacter.Canvas.getContext("2d")!.globalAlpha = 1.0;
		CurrentCharacter.CanvasBlink.getContext("2d")!.globalAlpha = 1.0;
		CharacterAppearanceBuildCanvas(CurrentCharacter);
	});

	CommandCombine({
		Tag: "connect",
		Description: "Remotely connect to target player using DOGS remote control",
		Action: async (argumentsString: string, message: string, args: string[]) => {
			const targetNumber = parseInt(args[0], 10);
			if (!targetNumber) {
				return messagesManager.sendLocal(
					`Example: /connect <member number>`
				);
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
				return toastsManager.error({
					title: "Connection rejected",
					message: response.data.rejectReason,
					duration: 6000
				});
			}

			if (!response.data?.bundle) return;
			if (!ServerPlayerIsInChatRoom()) return;
			if (CurrentScreen !== "ChatRoom") CommonSetScreen("Online", "ChatRoom");

			try {
				// Ensure required fields like ID and MemberNumber are always populated before CharacterLoadOnline runs
				const safeBundle = {
					...response.data.bundle,
					ID: resolveSafeOnlineId(targetNumber, (response.data.bundle as { ID?: unknown }).ID),
					MemberNumber: response.data.bundle.MemberNumber ?? targetNumber,
					AssetFamily: response.data.bundle.AssetFamily ?? "Female3DCG",
					Appearance: Array.isArray(response.data.bundle.Appearance) ? response.data.bundle.Appearance : []
				} as ServerAccountDataSynced;

				const C = CharacterLoadOnline(safeBundle, targetNumber);
				if (response.data.dogsStorage && typeof response.data.dogsStorage === "object") {
					C.DOGS = response.data.dogsStorage;
					applyReceivedLockFlags(C, C.DOGS);
				}
				remoteControlNewDeviousPadlockGroups.clear();
				remoteControlTargetMemberNumber = targetNumber;
				remoteControlTargetOnlineId = safeBundle.ID;
				setRemoteControlIsInteracting(true);
				ChatRoomFocusCharacter(C);
				if (!C.AllowItem) C.AllowItem = true;
				DialogChangeMode("items");
				DialogChangeFocusToGroup(C, "ItemArms");
			} catch (error) {
				setRemoteControlIsInteracting(false);
				logger.error("Failed to open remote control character dialog:", error);
				toastsManager.error({
					title: "Remote control failed",
					message: "Could not open target character menu. Check browser console for details.",
					duration: 6000
				});
			}
		}
	});
}
