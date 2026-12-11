import { modStorage } from "./storage";
import { getNickname } from "zois-core";
import { HookPriority } from "zois-core/patching";
import { messagesManager } from "zois-core/messaging";
import { toastsManager } from "zois-core/toasts";
import { BaseModule, LoadingStrategy, ModuleContext, ModuleLoadingStrategy } from "zois-core/modules";
import { importAppearance, serverAppearanceBundleToAppearance } from "zois-core/wardrobe";
import { RemorphConnectResponseMessage, RemorphConnectResponseMessageDto } from "src/dtos/remorphConnectResponseMessageDto";
import { dialogsManager } from "zois-core/dialogs";
import { logger } from "zois-core/logging";
import { setPosition, setSize } from "zois-core/ui";
import { cloneDeep, isEqual } from "lodash-es";
import { getText } from "zois-core/localization";

export enum RemoteConnectMinimumRole {
	FRIEND = 0,
	WHITELIST = 1,
	LOVER = 2,
	OWNER = 3
}

export enum ConnectionRejectReason {
	NOT_ALLOWED = "NOT_ALLOWED",
	NOT_IN_CHAT_ROOM = "NOT_IN_CHAT_ROOM",
	BUSY = "BUSY"
}

export interface AllowedActions {
	useRemotes: boolean
	changeItems: boolean
	importOutfitFromCode: boolean
}

@LoadingStrategy(ModuleLoadingStrategy.AFTER_LOGIN)
export class RemorphModule extends BaseModule {
	private unloadCallbacks: (() => void)[] = [];
	public connectedMemberNumber: number | null = null;
	public readonly initialInteractionState = {
		isInteracting: false,
		allowedActions: {
			useRemotes: false,
			changeItems: false,
			importOutfitFromCode: false
		}
	};
	public interactionState = cloneDeep(this.initialInteractionState);
	public connectionToastId: string | null = null;

	public onLoad(context: ModuleContext): void {
		this.unloadCallbacks.push(
			messagesManager.onRequest("remorphConnect", (data, sender, senderName) => {
				const senderNumber = typeof sender === "number" ? sender : sender.MemberNumber!;
				if (this.connectedMemberNumber !== null) {
					return {
						rejectReason: ConnectionRejectReason.BUSY
					};
				}
				if (!this.allowConnectionFrom(senderNumber)) {
					return {
						rejectReason: ConnectionRejectReason.NOT_ALLOWED
					};
				}
				if (!ServerPlayerIsInChatRoom()) {
					return {
						rejectReason: ConnectionRejectReason.NOT_IN_CHAT_ROOM
					};
				}
				this.connectedMemberNumber = senderNumber;
				this.connectionToastId = toastsManager.spinner({
					title: getText("toasts.remorph_connection"),
					message: getText("toasts.established_connection_via_remorph", {
						memberName: senderName ?? "-",
						memberNumber: senderNumber
					}),
					buttons: [{
						name: getText("common.disconnect"),
						action: () => {
							toastsManager.removeSpinner(this.connectionToastId!);
							if (this.connectedMemberNumber !== null) {
								messagesManager.sendRequest({
									type: "beep",
									message: "remorphForceDisconnect",
									target: this.connectedMemberNumber
								});
								this.connectedMemberNumber = null;
							}
						}
					}]
				});
				const pb = ServerPackItemPermissions(Player.PermissionItems);
				return {
					bundle: {
						ID: Player.CharacterID,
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
						WhiteList: [],
						Appearance: ServerAppearanceBundle(Player.Appearance),
					},
					allowedActions: {
						useRemotes: modStorage.remoteControl?.allowedActions?.useRemotes ?? false,
						changeItems: modStorage.remoteControl?.allowedActions?.changeItems ?? false,
						importOutfitFromCode: modStorage.remoteControl?.allowedActions?.importOutfitFromCode ?? false
					}
				};
			}),
			messagesManager.onRequest("remorphForceDisconnect", (data, sender) => {
				const senderNumber = typeof sender === "number" ? sender : sender.MemberNumber ?? -1;
				if (this.interactionState.isInteracting && senderNumber === CurrentCharacter?.MemberNumber) {
					this.resetInteractionState();
					DialogLeave();
					toastsManager.info({
						message: getText("toasts.remorph_connection_closed"),
						duration: 4500
					});
					return true;
				}
				return false;
			}),
			messagesManager.onRequest("remorphDisconnect", (data, sender) => {
				const senderNumber = typeof sender === "number" ? sender : sender.MemberNumber ?? -1;
				if (this.connectedMemberNumber !== senderNumber) return false;
				this.connectedMemberNumber = null;
				if (this.connectionToastId) toastsManager.removeSpinner(this.connectionToastId);
				return true;
			}),
			messagesManager.onRequest("remorphUpdate", (data: { bundle: AppearanceBundle }, sender, senderName) => {
				const senderNumber = typeof sender === "number" ? sender : sender.MemberNumber ?? -1;

				if (
					this.connectedMemberNumber !== senderNumber ||
					!data.bundle
				) {
					return {
						wasChanged: false
					};
				}

				try {
					const diffs = ServerBuildAppearanceDiff("Female3DCG", Player.Appearance, data.bundle);

					if (
						!modStorage.remoteControl?.allowedActions?.useRemotes &&
						!modStorage.remoteControl?.allowedActions?.changeItems &&
						!modStorage.remoteControl?.allowedActions?.importOutfitFromCode
					) {
						return {
							wasChanged: false
						};
					}

					if (
						!modStorage.remoteControl?.allowedActions?.changeItems &&
						!modStorage.remoteControl?.allowedActions?.importOutfitFromCode &&
						!this.hasOnlyChangesMadeByUseRemote(diffs)
					) {
						return {
							wasChanged: false
						};
					}

					const changed = {
						added: [] as string[],
						modified: [] as string[],
						removed: [] as string[]
					};

					for (const [group, [previousItem, nextItem]] of Object.entries(diffs)) {
						if (!previousItem && nextItem) {
							changed.added.push(nextItem.Asset.Description);
						} else if (previousItem && !nextItem) {
							changed.removed.push(previousItem.Asset.Description);
						} else if (
							previousItem &&
							nextItem &&
							!isEqual(previousItem.Property, nextItem.Property)
						) {
							changed.modified.push(previousItem.Asset.Description);
						}
					}

					const added = changed.added.length === 0 ? getText("common.nothing") : changed.added.join(", ");
					const modified = changed.modified.length === 0 ? getText("common.nothing") : changed.modified.join(", ");
					const removed = changed.removed.length === 0 ? getText("common.nothing") : changed.removed.join(", ");

					ServerAppearanceLoadFromBundle(
						Player,
						Player.AssetFamily,
						data.bundle,
						senderNumber
					);
					ChatRoomCharacterUpdate(Player);

					const message = document.createElement("div");
					message.innerHTML += `${getText("chat.changed_appearance_via_remorph", { memberName: senderName ?? "-", memberNumber: senderNumber })}<br/>`;
					message.innerHTML += `<b>+ ${getText("common.added")}</b> ${added}<br/>`;
					message.innerHTML += `<b>${getText("common.modified")}</b> ${modified}<br/>`;
					message.innerHTML += `<b>- ${getText("common.removed")}</b> ${removed}<br/>`;
					messagesManager.sendLocal(message);

					if (modStorage.remoteControl?.notifyOthers ?? true) {
						messagesManager.sendAction(`${senderName} (${senderNumber}) changed ${getNickname(Player)}'s appearance via remorph`);
					}
				} catch {
					this.connectedMemberNumber = null;
					if (this.connectionToastId) toastsManager.removeSpinner(this.connectionToastId);
					return {
						wasChanged: false
					};
				}

				this.connectedMemberNumber = null;
				if (this.connectionToastId) toastsManager.removeSpinner(this.connectionToastId);

				return {
					wasChanged: true
				};
			})
		);

		context.hookFunction("DialogMenuButtonBuild", HookPriority.ADD_BEHAVIOR, (args, next) => {
			next(args);
			if (!this.interactionState.isInteracting) return;
			const hideButtons = ["Activity"] as DialogMenuButtonType[];
			if (!this.interactionState.allowedActions.useRemotes && !this.interactionState.allowedActions.changeItems && !this.interactionState.allowedActions.importOutfitFromCode) hideButtons.push("Remote");
			if (!this.interactionState.allowedActions.changeItems && !this.interactionState.allowedActions.importOutfitFromCode) {
				hideButtons.push("ColorChange", "Dismount", "Escape", "Lock", "PickLock", "Remove", "Use", "ColorDefault", "ColorSelect", "Layering", "TightenLoosen");
			}
			DialogMenuButton = DialogMenuButton.filter((btn) => !hideButtons.includes(btn));
		});

		context.hookFunction("DialogLeave", HookPriority.ADD_BEHAVIOR, (args, next) => {
			if (this.interactionState.isInteracting) return DialogLeaveFocusItem();
			ElementRemove("dogs-import-from-code");
			return next(args);
		});

		context.hookFunction("DialogMenuBack", HookPriority.ADD_BEHAVIOR, async (args, next) => {
			const C = CurrentCharacter;
			if (!C || !C.MemberNumber) return next(args);
			if (this.interactionState.isInteracting && DialogMenuMode === "items") {
				if (
					(
						!this.interactionState.allowedActions.useRemotes &&
						!this.interactionState.allowedActions.changeItems &&
						!this.interactionState.allowedActions.importOutfitFromCode
					) || !(await dialogsManager.confirm({ message: getText("dialogs.confirm_apply_changes") }))
				) {
					messagesManager.sendRequest({
						type: "beep",
						message: "remorphDisconnect",
						target: C.MemberNumber
					});
					this.resetInteractionState();
					DialogLeave();
					return;
				}

				const toastId = toastsManager.spinner({
					title: getText("toasts.updating_appearance"),
					message: `${getText("common.member_number")}: ${C.MemberNumber}`
				});

				const response = await messagesManager.sendRequest<{
					wasChanged: boolean
				}>({
					type: "beep",
					message: "remorphUpdate",
					data: {
						bundle: ServerAppearanceBundle(C.Appearance)
					},
					target: C.MemberNumber
				});

				toastsManager.removeSpinner(toastId);
				this.resetInteractionState();
				DialogLeave();

				if (response.isError) {
					return toastsManager.error({
						message: getText("toasts.changes_not_applied"),
						duration: 5000
					});
				}

				if (response.data?.wasChanged) {
					toastsManager.success({
						message: getText("toasts.changes_applied"),
						duration: 5000
					});
				} else {
					toastsManager.error({
						message: getText("toasts.changes_not_applied"),
						duration: 5000
					});
				}
				return;
			}
			return next(args);
		});

		context.hookFunction("DialogDraw", HookPriority.OBSERVE, (args, next) => {
			const ctx = CurrentCharacter?.Canvas?.getContext("2d");
			const blinkCtx = CurrentCharacter?.CanvasBlink?.getContext("2d");
			if (!ctx || !blinkCtx || !CurrentCharacter) return next(args);
			if (!this.interactionState.isInteracting) return next(args);
			next(args);
			ctx.globalAlpha = 1.0;
			blinkCtx.globalAlpha = 1.0;
			CharacterAppearanceBuildCanvas(CurrentCharacter);
		});

		context.hookFunction("DialogLoad", HookPriority.OBSERVE, (args, next) => {
			if (this.interactionState.isInteracting && this.interactionState.allowedActions.importOutfitFromCode) {
				const button = ElementButton.Create(
					"dogs-import-from-code",
					async () => {
						const code = await dialogsManager.prompt({
							message: getText("dialogs.outfit_code")
						});
						if (code === false || CurrentCharacter === null) return;
						try {
							const serverAppearanceBundle = JSON.parse(LZString.decompressFromBase64(code) ?? "") as AppearanceBundle;
							const appearanceBundle = serverAppearanceBundleToAppearance("Female3DCG", serverAppearanceBundle);
							importAppearance(CurrentCharacter, appearanceBundle, ["Binds", "Collar", "Cosplay", "Locks"], CurrentCharacter, false, false);
						} catch (e) {
							logger.error("Failed to import outfit from code:", code, e);
							toastsManager.error({
								message: getText("toasts.failed_import_outfit"),
								duration: 4000
							});
						}
					},
					{
						image: "Icons/Import.png",
						tooltip: getText("tooltips.import_outfit_from_code"),
						tooltipPosition: "right"
					}
				);
				setPosition(button, 15, 15);
				setSize(button, 90, 90);
				document.body.append(button);
			}
			return next(args);
		});

		context.hookFunction("ChatRoomCharacterItemUpdate", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
			if (this.interactionState.isInteracting) return;
			return next(args);
		});

		context.hookFunction("ElementButton.CreateForAsset", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
			const [idPrefix, asset, C, onClick, options] = args;
			if (
				this.interactionState.isInteracting &&
				!this.interactionState.allowedActions.changeItems &&
				!this.interactionState.allowedActions.importOutfitFromCode
			) {
				args[4] = {
					...options,
					disabled: true
				};
			}
			return next(args);
		});

		context.hookFunction("CharacterSetFacialExpression", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
			if (this.interactionState.isInteracting) return;
			return next(args);
		});

		context.commandCombine({
			Tag: "connect",
			Description: "Remotely connect to target player using DOGS Remorph",
			Action: async (argumentsString: string, message: string, args: string[]) => {
				const targetNumber = parseInt(args[0], 10);
				if (!targetNumber) {
					return messagesManager.sendLocal(
						`Example: /connect <member number>`
					);
				}

				const toastId = toastsManager.spinner({
					title: getText("toasts.connecting"),
					message: `${getText("common.member_number")}: ${targetNumber}`
				});

				const response = await messagesManager.sendRequest<RemorphConnectResponseMessage>({
					type: "beep",
					message: "remorphConnect",
					target: targetNumber,
					responseDto: RemorphConnectResponseMessageDto
				});

				toastsManager.removeSpinner(toastId);

				if (response.isError) {
					return toastsManager.error({
						title: getText("toasts.connection_not_established"),
						message: getText("toasts.no_response_received_from_target"),
						duration: 6000
					});
				}

				if (response.data === undefined) return;

				if (response.data.rejectReason) {
					return toastsManager.error({
						title: "Connection rejected",
						message: response.data.rejectReason,
						duration: 6000
					});
				}

				if (!ServerPlayerIsInChatRoom()) return;
				if (CurrentScreen !== "ChatRoom") CommonSetScreen("Online", "ChatRoom");
				const C = CharacterLoadOnline(response.data.bundle, targetNumber);
				this.interactionState.isInteracting = true;
				this.interactionState.allowedActions = response.data.allowedActions;
				ChatRoomFocusCharacter(C);
				if (!C.AllowItem) C.AllowItem = true;
				DialogChangeMode("items");
				DialogChangeFocusToGroup(C, "ItemArms");
			}
		});
	}

	public allowConnectionFrom(targetId: number): boolean {
		if (!modStorage.remoteControl?.state) return false;
		if (modStorage.remoteControl?.connectMinimumRole === RemoteConnectMinimumRole.WHITELIST) {
			return (
				Player.IsLoverOfMemberNumber(targetId) ||
				Player.IsOwnedByMemberNumber(targetId) ||
				Player.WhiteList.includes(targetId)
			);
		}
		if (modStorage.remoteControl?.connectMinimumRole === RemoteConnectMinimumRole.LOVER) {
			return (
				Player.IsLoverOfMemberNumber(targetId) ||
				Player.IsOwnedByMemberNumber(targetId)
			);
		}
		if (modStorage.remoteControl?.connectMinimumRole === RemoteConnectMinimumRole.OWNER) {
			return Player.IsOwnedByMemberNumber(targetId);
		}
		return Player.FriendList.includes(targetId);
	}

	public hasOnlyChangesMadeByUseRemote(diffs: Record<string, [Item | null, Item | null]>): boolean {
		for (const [group, [previousItem, nextItem]] of Object.entries(diffs)) {
			if (!previousItem && !nextItem) continue;

			if (!previousItem || !nextItem) return false;

			if (
				previousItem.Asset.Group.Name !== group ||
				nextItem.Asset.Group.Name !== group ||
				previousItem.Asset.Name !== nextItem.Asset.Name ||
				!isEqual(previousItem.Color, nextItem.Color) ||
				!isEqual(previousItem.Difficulty, nextItem.Difficulty) ||
				!isEqual(previousItem.Craft, nextItem.Craft)
			) {
				return false;
			}

			if (isEqual(previousItem.Property, nextItem.Property)) continue;

			if (!InventoryItemHasEffect(previousItem, "UseRemote")) return false;
		}

		return true;
	}

	public resetInteractionState() {
		this.interactionState = cloneDeep(this.initialInteractionState);

	}

	public onUnload(): void {
		this.unloadCallbacks.forEach((c) => c());
		this.unloadCallbacks = [];
	}
}

export const remorphModule = new RemorphModule();