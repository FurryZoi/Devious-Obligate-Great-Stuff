import { messagesManager } from "zois-core/messaging";
import { HookPriority } from "zois-core/patching";
import { AllowedActions, RemoteConnectMinimumRole } from "./remorph";
import { PutPadlockMinimumRole, KeyHolderMinimumRole, BasePadlock, DeviousPadlockSettings } from "./deviousPadlock";
import { logger } from "zois-core/logging";
import { BaseModule, LoadingStrategy, ModuleContext, ModuleLoadingStrategy } from "zois-core/modules";
import { version } from "src/../package.json";
import { cloneDeep } from "lodash-es";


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
        type: "PIN-Code" | "password"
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

function migrateLegacyPadlockConfig(config: Record<string, any>, withItemData = false): void {
    const baseLock = normalizeBasePadlock(
        config.baseLock ??
        config.lockedBy ??
        config.basePadlock ??
        config.item?.property?.LockedBy
    ) ?? BasePadlock.EXCLUSIVE;

    config.baseLock = baseLock;
    config.minimumRole = normalizeMinimumRole(baseLock, config.minimumRole);
    if (baseLock !== BasePadlock.EXCLUSIVE) {
        config.memberNumbers = [];
    }

    if (withItemData && config.item && typeof config.item === "object") {
        config.item.property ??= {};
        config.item.property.LockedBy = baseLock;
        if (typeof config.owner === "number") {
            config.item.property.LockMemberNumber = config.owner;
        }
    }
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


        migrateModStorage();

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

    public getStorage(): ModStorage {
        return cloneDeep(modStorage);
    }

    public onUnload(): void {
        this.unloadCallbacks.forEach((c) => c());
        this.unloadCallbacks = [];
    }
}

function migrateModStorage(): void {
    if (typeof modStorage.deviousPadlock?.itemGroups === "object") {
        Object.values(modStorage.deviousPadlock.itemGroups as object).forEach((d) => {
            if (d.item.Name) {
                d.item.name = d.item.Name;
                delete d.item.Name;
            }
            if (d.item.Color) {
                d.item.color = d.item.Color;
                delete d.item.Color;
            }
            if (d.item.Craft) {
                d.item.craft = d.item.Craft;
                delete d.item.Craft;
            }
            if (d.item.Property) {
                d.item.property = d.item.Property;
                delete d.item.Property;
            }
            if (d.accessPermission !== undefined) {
                d.minimumRole = d.accessPermission;
                delete d.accessPermission;
            }
            if (Array.isArray(d.blockedCommands)) {
                delete d.blockedCommands;
            }
            migrateLegacyPadlockConfig(d, true);
            delete d.item.Difficulty;
            delete d.item.Group;
        });
    }
    if (Array.isArray(modStorage.deviousPadlock?.profiles)) {
        modStorage.deviousPadlock.profiles.forEach((profile) => {
            const legacyBlockedCommands = (profile as unknown as Record<string, unknown>).blockedCommands;
            if (Array.isArray(legacyBlockedCommands)) {
                delete (profile as unknown as Record<string, unknown>).blockedCommands;
            }
            migrateLegacyPadlockConfig(profile as Record<string, any>);
        });
    }
    if (Array.isArray(modStorage.deviousPadlock?.synced)) {
        modStorage.deviousPadlock.synced.forEach((config) => {
            const legacyBlockedCommands = (config as Record<string, unknown>).blockedCommands;
            if (Array.isArray(legacyBlockedCommands)) {
                delete (config as Record<string, unknown>).blockedCommands;
            }
            config.groupNames = [...new Set(config.groupNames ?? [])];
            migrateLegacyPadlockConfig(config as Record<string, any>);
        });
    }
    //@ts-ignore
    if (typeof modStorage.remoteControl?.permission === "number") {
        //@ts-ignore
        modStorage.remoteControl.connectMinimumRole = modStorage.remoteControl.permission;
        //@ts-ignore
        delete modStorage.remoteControl.permission;
    }
    //@ts-ignore
    if (typeof modStorage.deviousPadlock?.permission === "number") {
        //@ts-ignore
        modStorage.deviousPadlock.putMinimumRole = modStorage.deviousPadlock.permission;
        //@ts-ignore
        delete modStorage.deviousPadlock.permission;
    }
    syncStorage();
}


export function syncStorage(): void {
    if (typeof modStorage !== "object") return;
    Player.ExtensionSettings.DOGS = LZString.compressToBase64(JSON.stringify(modStorage));
    ServerPlayerExtensionSettingsSync("DOGS");
    messagesManager.sendPacket("syncStorage", {
        storage: modStorage,
    });
}
