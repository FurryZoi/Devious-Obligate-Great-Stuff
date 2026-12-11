import { messagesManager } from "zois-core/messaging";
import { HookPriority } from "zois-core/patching";
import { AllowedActions, RemoteConnectMinimumRole } from "./remorph";
import { PutPadlockMinimumRole, KeyHolderMinimumRole, BasePadlock, DeviousPadlockSettings } from "./deviousPadlock";
import { logger } from "zois-core/logging";
import { BaseModule, ExposePolicy, LoadingStrategy, ModuleContext, ModuleLoadingStrategy } from "zois-core/modules";
import { version } from "src/../package.json";
import { runMigrations } from "zois-core/migration";


export type SavedItem = {
    name: string
    color?: BCColor[]
    craft?: CraftingPartialItem
    property?: ItemPropertiesMinimized
}

export interface DeviousPadlockProfile {
    name: string
    baseLock?: BasePadlock
    minimumRole?: KeyHolderMinimumRole
    memberNumbers?: number[]
    note?: string
    preventCheatCommands?: boolean
    // Legacy field kept for storage migration support.
    blockedCommands?: string[]
    unlockTime?: string
    combination?: {
        type: "pin-code" | "password"
        value: string
    }
}

export interface ModStorage {
    remoteControl?: {
        state?: boolean
        notifyOthers?: boolean
        connectMinimumRole?: RemoteConnectMinimumRole
        allowedActions?: Partial<AllowedActions>
    },
    deviousPadlock?: {
        state?: boolean
        putMinimumRole?: PutPadlockMinimumRole
        profiles?: DeviousPadlockProfile[]
        synced?: (
            Omit<DeviousPadlockSettings, "item" | "owner"> & {
                groupNames: AssetGroupItemName[]
            }
        )[]
        itemGroups?: Partial<Record<AssetGroupItemName, DeviousPadlockSettings>>
    },
    version: string
}


export let modStorage: ModStorage = { version };

const VALID_MINIMUM_ROLES = new Set<number>(
    Object.values(KeyHolderMinimumRole).filter((value): value is number => typeof value === "number")
);

function normalizeBasePadlock(value: unknown): BasePadlock | undefined {
    if (typeof value !== "string") return undefined;
    if ((Object.values(BasePadlock) as string[]).includes(value)) {
        return value as BasePadlock;
    }
    const normalizedValue = value.toLowerCase();
    if (normalizedValue.includes("owner")) return BasePadlock.OWNER;
    if (normalizedValue.includes("lover")) return BasePadlock.LOVERS;
    if (normalizedValue.includes("exclusive")) return BasePadlock.EXCLUSIVE;
    return undefined;
}

function normalizeMinimumRole(baseLock: BasePadlock, value: unknown): KeyHolderMinimumRole {
    const numericValue = typeof value === "number"
        ? value
        : typeof value === "string"
            ? Number(value)
            : undefined;
    const currentMinimumRole = numericValue !== undefined && Number.isInteger(numericValue) && VALID_MINIMUM_ROLES.has(numericValue)
        ? numericValue as KeyHolderMinimumRole
        : undefined;

    if (baseLock === BasePadlock.LOVERS) {
        if (currentMinimumRole === KeyHolderMinimumRole.OWNER) return currentMinimumRole;
        return KeyHolderMinimumRole.LOVER;
    }
    if (baseLock === BasePadlock.OWNER) return KeyHolderMinimumRole.OWNER;
    return currentMinimumRole ?? KeyHolderMinimumRole.EVERYONE_EXCEPT_WEARER;
}

@LoadingStrategy(ModuleLoadingStrategy.AFTER_LOGIN)
export class StorageModule extends BaseModule {
    private unloadCallbacks: (() => void)[] = [];

    public onLoad(context: ModuleContext): void {
        try {
            if (typeof Player.ExtensionSettings.DOGS === "string") {
                const data = LZString.decompressFromBase64(Player.ExtensionSettings.DOGS)
                if (data) {
                    modStorage = JSON.parse(data);
                    modStorage.version ??= version;
                }
            }
        } catch (error) {
            logger.error("Failed to load existing storage:", error);
        }

        if (runMigrations(modStorage.version).length > 0) {
            syncStorage();
        }

        this.unloadCallbacks.push(
            messagesManager.onPacket("syncStorage", (data, sender) => {
                if (!sender.DOGS) {
                    messagesManager.sendPacket("syncStorage", {
                        storage: modStorage
                    }, sender.MemberNumber);
                }
                sender.DOGS = data.storage;
            })
        );

        messagesManager.sendPacket("syncStorage", {
            storage: modStorage,
        });

        context.hookFunction("ChatRoomSync", HookPriority.OBSERVE, (args, next) => {
            const ret = next(args);
            messagesManager.sendPacket("syncStorage", {
                storage: modStorage,
            });
            return ret;
        });
    }

    @ExposePolicy({ returnValueImmutable: true })
    public getStorage(): ModStorage {
        return modStorage;
    }

    public onUnload(): void {
        this.unloadCallbacks.forEach((c) => c());
        this.unloadCallbacks = [];
    }
}

export function syncStorage(): void {
    if (typeof modStorage !== "object") return;
    Player.ExtensionSettings.DOGS = LZString.compressToBase64(JSON.stringify(modStorage));
    ServerPlayerExtensionSettingsSync("DOGS");
    messagesManager.sendPacket("syncStorage", {
        storage: modStorage,
    });
}

export function clearStorage(): void {
    if (typeof modStorage !== "object") return;
    modStorage = { version };
}

export const storageModule = new StorageModule();