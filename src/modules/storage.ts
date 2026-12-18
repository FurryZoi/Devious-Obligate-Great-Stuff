import { MOD_DATA } from "zois-core";
import { messagesManager } from "zois-core/messaging";
import { HookPriority } from "zois-core/patching";
import { safeHookOptional } from "./safeHook";
import { RemoteConnectMinimumRole } from "./remoteControl";
import {
    PutPadlockMinimumRole,
    KeyHolderMinimumRole,
    BasePadlock,
    DeviousPadlockSettings,
    enforceImmersiveSettings,
    HONEST_LOCK_MARKER,
    MAX_COMBINATION_HINT_LENGTH,
    SyncablePadlockConfig
} from "./deviousPadlock";
import { logger } from "zois-core/logging";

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
    preventCheatButtons?: boolean
    // Legacy field kept for storage migration support.
    blockedCommands?: string[]
    unlockTime?: string
    combination?: {
        type: "PIN-Code" | "password"
        value: string
    }
    combinationHint?: string
    multiStepUnlock?: boolean
    removeItemOnTimerExpire?: boolean
}

export interface ModStorage {
    remoteControl: {
        state?: boolean
        notifyOthers?: boolean
        connectMinimumRole?: RemoteConnectMinimumRole
    },
    deviousPadlock: {
        state?: boolean
        immersive?: boolean
        putMinimumRole?: PutPadlockMinimumRole
        profiles?: DeviousPadlockProfile[]
        synced?: (
            Omit<DeviousPadlockSettings, "item" | "owner" | "lockTag" | "lockedAt"> & {
                groupNames: AssetGroupItemName[]
            }
        )[]
        itemGroups?: Partial<Record<AssetGroupItemName, DeviousPadlockSettings>>
    },
    misc: {
        showRoomIndicator?: boolean
    }
    version: string
}

export let modStorage: ModStorage;

const VALID_MINIMUM_ROLES = new Set<number>(
    Object.values(KeyHolderMinimumRole).filter((value): value is number => typeof value === "number")
);

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SAFE_GROUP_NAME_PATTERN = /^[A-Za-z0-9_]{1,64}$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/i;
const MAX_NOTE_LENGTH = 5000;
const MAX_PROFILE_NAME_LENGTH = 60;

/**
 * Strips HTML-active characters and control characters from untrusted plain text
 * (e.g. version strings, profile names, remote rejection reasons) to prevent XSS.
 */
export function sanitizePlainText(value: unknown, maxLength = 200): string {
    if (typeof value !== "string") return "";
    return value
        .replace(/[\u0000-\u001F\u007F]/g, "")
        .replace(/[<>&"']/g, "")
        .trim()
        .slice(0, maxLength);
}

function isValidItemGroupName(name: unknown): name is AssetGroupItemName {
    if (typeof name !== "string") return false;
    if (FORBIDDEN_OBJECT_KEYS.has(name) || !SAFE_GROUP_NAME_PATTERN.test(name)) return false;
    if (typeof AssetGroupGet === "function") {
        const group = AssetGroupGet("Female3DCG", name as AssetGroupName);
        return Boolean(group && group.IsItem());
    }
    return true;
}

function sanitizeIsoDateString(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 64) return undefined;
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return undefined;
    return parsed.toISOString();
}

function sanitizePositiveIntArray(value: unknown): number[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const unique = new Set<number>();
    for (const raw of value) {
        if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
            unique.add(raw);
            if (unique.size >= 200) break;
        }
    }
    return unique.size > 0 ? [...unique] : undefined;
}

function sanitizeIncomingCombination(
    raw: unknown
): { type: "PIN-Code" | "password"; hash: string } | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const rec = raw as Record<string, unknown>;
    const type = rec.type === "PIN-Code" || rec.type === "password" ? rec.type : undefined;
    const hash = typeof rec.hash === "string" && SHA256_HEX_PATTERN.test(rec.hash.trim())
        ? rec.hash.trim().toLowerCase()
        : undefined;
    if (!type || !hash) return undefined;
    return { type, hash };
}

function sanitizeIncomingSyncableFields(raw: Record<string, unknown>): SyncablePadlockConfig {
    const clean: SyncablePadlockConfig = {};

    const baseLock = normalizeBasePadlock(raw.baseLock);
    if (baseLock) clean.baseLock = baseLock;

    if (typeof raw.minimumRole === "number" && Number.isInteger(raw.minimumRole) && VALID_MINIMUM_ROLES.has(raw.minimumRole)) {
        clean.minimumRole = raw.minimumRole as KeyHolderMinimumRole;
    }

    const memberNumbers = sanitizePositiveIntArray(raw.memberNumbers);
    if (memberNumbers) clean.memberNumbers = memberNumbers;

    if (typeof raw.note === "string" && raw.note.length > 0) {
        clean.note = raw.note.slice(0, MAX_NOTE_LENGTH);
    }

    if (raw.preventCheatCommands === true) clean.preventCheatCommands = true;
    if (raw.preventCheatButtons === true) clean.preventCheatButtons = true;

    const unlockTime = sanitizeIsoDateString(raw.unlockTime);
    if (unlockTime) clean.unlockTime = unlockTime;

    if (raw.removeItemOnTimerExpire === true) clean.removeItemOnTimerExpire = true;

    const combination = sanitizeIncomingCombination(raw.combination);
    if (combination) clean.combination = combination;

    if (typeof raw.combinationHint === "string" && raw.combinationHint.trim().length > 0) {
        clean.combinationHint = raw.combinationHint.replace(/\r\n/g, "\n").trim().slice(0, MAX_COMBINATION_HINT_LENGTH);
    }

    if (raw.multiStepUnlock === true) clean.multiStepUnlock = true;

    return clean;
}

/**
 * Strictly validates and rebuilds an incoming DOGS ModStorage object from another player
 * (via syncStorage packets or Remote Control responses) so malicious HTML/JS payloads
 * or prototype pollution keys can never enter local character state or UI rendering.
 */
export function sanitizeIncomingModStorage(rawStorage: unknown): ModStorage | null {
    if (!rawStorage || typeof rawStorage !== "object" || Array.isArray(rawStorage)) {
        return null;
    }

    const src = rawStorage as Record<string, unknown>;
    const validRemoteRoles = new Set<number>(
        Object.values(RemoteConnectMinimumRole).filter((v): v is number => typeof v === "number")
    );
    const validPutRoles = new Set<number>(
        Object.values(PutPadlockMinimumRole).filter((v): v is number => typeof v === "number")
    );

    // 1. Remote Control settings
    const cleanRemoteControl: ModStorage["remoteControl"] = {};
    if (src.remoteControl && typeof src.remoteControl === "object" && !Array.isArray(src.remoteControl)) {
        const rc = src.remoteControl as Record<string, unknown>;
        if (typeof rc.state === "boolean") cleanRemoteControl.state = rc.state;
        if (typeof rc.notifyOthers === "boolean") cleanRemoteControl.notifyOthers = rc.notifyOthers;
        if (typeof rc.connectMinimumRole === "number" && validRemoteRoles.has(rc.connectMinimumRole)) {
            cleanRemoteControl.connectMinimumRole = rc.connectMinimumRole as RemoteConnectMinimumRole;
        }
    }

    // 2. Devious Padlock settings
    const cleanDeviousPadlock: ModStorage["deviousPadlock"] = {};
    if (src.deviousPadlock && typeof src.deviousPadlock === "object" && !Array.isArray(src.deviousPadlock)) {
        const dp = src.deviousPadlock as Record<string, unknown>;
        if (typeof dp.state === "boolean") cleanDeviousPadlock.state = dp.state;
        if (typeof dp.immersive === "boolean") cleanDeviousPadlock.immersive = dp.immersive;
        if (typeof dp.putMinimumRole === "number" && validPutRoles.has(dp.putMinimumRole)) {
            cleanDeviousPadlock.putMinimumRole = dp.putMinimumRole as PutPadlockMinimumRole;
        }

        // Sanitize itemGroups (strict integer owner & valid item group keys)
        if (dp.itemGroups && typeof dp.itemGroups === "object" && !Array.isArray(dp.itemGroups)) {
            const rawGroups = dp.itemGroups as Record<string, unknown>;
            const cleanItemGroups: Partial<Record<AssetGroupItemName, DeviousPadlockSettings>> = {};
            let count = 0;

            for (const key of Object.keys(rawGroups)) {
                if (count >= 100) break;
                if (!isValidItemGroupName(key)) continue;

                const rawEntry = rawGroups[key];
                if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) continue;
                const entry = rawEntry as Record<string, unknown>;

                // CRITICAL XSS FIX: owner MUST be a strict non-negative integer
                if (typeof entry.owner !== "number" || !Number.isInteger(entry.owner) || entry.owner < 0) {
                    continue;
                }

                const rawItem = entry.item;
                if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
                const rawItemName = (rawItem as Record<string, unknown>).name;
                if (typeof rawItemName !== "string" || rawItemName.trim() === "") continue;
                const cleanItemName = sanitizePlainText(rawItemName, 128);
                if (!cleanItemName) continue;

                const syncable = sanitizeIncomingSyncableFields(entry);
                const cleanEntry: DeviousPadlockSettings = {
                    ...syncable,
                    item: { name: cleanItemName },
                    owner: entry.owner
                };

                if (entry.lockTag === HONEST_LOCK_MARKER) {
                    cleanEntry.lockTag = HONEST_LOCK_MARKER;
                }

                const lockedAt = sanitizeIsoDateString(entry.lockedAt);
                if (lockedAt) {
                    cleanEntry.lockedAt = lockedAt;
                }

                cleanItemGroups[key] = cleanEntry;
                count++;
            }

            if (count > 0) {
                cleanDeviousPadlock.itemGroups = cleanItemGroups;
            }
        }

        // Sanitize synced configurations
        if (Array.isArray(dp.synced)) {
            const cleanSynced: NonNullable<ModStorage["deviousPadlock"]["synced"]> = [];
            for (const rawSync of dp.synced.slice(0, 50)) {
                if (!rawSync || typeof rawSync !== "object" || Array.isArray(rawSync)) continue;
                const syncRec = rawSync as Record<string, unknown>;
                if (!Array.isArray(syncRec.groupNames)) continue;

                const validGroups = [...new Set(syncRec.groupNames.filter(isValidItemGroupName))];
                if (validGroups.length === 0) continue;

                cleanSynced.push({
                    ...sanitizeIncomingSyncableFields(syncRec),
                    groupNames: validGroups
                });
            }
            if (cleanSynced.length > 0) {
                cleanDeviousPadlock.synced = cleanSynced;
            }
        }
    }

    const cleanVersion = sanitizePlainText(src.version, 48) || "Unknown";

    return {
        version: cleanVersion,
        remoteControl: cleanRemoteControl,
        deviousPadlock: cleanDeviousPadlock,
        misc: {}
    };
}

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

    if (withItemData && config.item && typeof config.item === "object") {
        config.item.property ??= {};
        config.item.property.LockedBy = baseLock;
        if (typeof config.owner === "number") {
            config.item.property.LockMemberNumber = config.owner;
        }
    }
}

/**
 * Builds a lightweight, room-safe snapshot of modStorage for network broadcasting.
 * Strips private profiles (preventing plaintext combination leaks) and heavy local restore
 * fields so large outfits with many locks stay well within BC's hidden message size limit.
 */
export function buildPublicSyncStorage(): ModStorage {
    const publicItemGroups: Partial<Record<AssetGroupItemName, DeviousPadlockSettings>> = {};
    const sourceGroups = modStorage?.deviousPadlock?.itemGroups ?? {};

    for (const rawGroup of Object.keys(sourceGroups)) {
        const groupName = rawGroup as AssetGroupItemName;
        const entry = sourceGroups[groupName];
        if (!entry || !entry.item?.name) continue;

        const compactEntry: DeviousPadlockSettings = {
            item: { name: entry.item.name },
            owner: entry.owner
        };

        if (entry.lockTag) compactEntry.lockTag = entry.lockTag;
        if (entry.lockedAt) compactEntry.lockedAt = entry.lockedAt;
        if (entry.baseLock) compactEntry.baseLock = entry.baseLock;
        if (entry.minimumRole !== undefined) compactEntry.minimumRole = entry.minimumRole;
        if (Array.isArray(entry.memberNumbers) && entry.memberNumbers.length > 0) {
            compactEntry.memberNumbers = entry.memberNumbers;
        }
        if (entry.note) compactEntry.note = entry.note;
        if (entry.preventCheatCommands) compactEntry.preventCheatCommands = true;
        if (entry.preventCheatButtons) compactEntry.preventCheatButtons = true;
        if (entry.unlockTime) compactEntry.unlockTime = entry.unlockTime;
        if (entry.removeItemOnTimerExpire) compactEntry.removeItemOnTimerExpire = true;
        if (entry.combination) compactEntry.combination = entry.combination;
        if (entry.combinationHint) compactEntry.combinationHint = entry.combinationHint;
        if (entry.multiStepUnlock) compactEntry.multiStepUnlock = true;

        publicItemGroups[groupName] = compactEntry;
    }

    return {
        version: MOD_DATA.version || modStorage.version,
        remoteControl: modStorage.remoteControl ?? {},
        misc: {},
        deviousPadlock: {
            state: modStorage.deviousPadlock?.state,
            immersive: modStorage.deviousPadlock?.immersive,
            putMinimumRole: modStorage.deviousPadlock?.putMinimumRole,
            synced: modStorage.deviousPadlock?.synced,
            itemGroups: publicItemGroups
        }
    };
}

export function applyReceivedLockFlags(sender: Character, storage: ModStorage): void {
    const itemGroups = storage?.deviousPadlock?.itemGroups;
    if (!itemGroups || !Array.isArray(sender?.Appearance)) return;
    for (const item of sender.Appearance) {
        const groupName = item.Asset?.Group?.Name as AssetGroupItemName | undefined;
        if (!groupName) continue;
        const entry = itemGroups[groupName];
        if (entry && entry.item?.name === item.Asset?.Name && item.Property?.LockedBy) {
            item.Property.IsDeviousLock = true;
            if (entry.lockTag) {
                (item.Property as Record<string, unknown>).HonestLock = entry.lockTag;
            }
        }
    }
}

export function initStorage(): void {
    const defaults = {
        remoteControl: {},
        deviousPadlock: {},
        misc: {},
        version: MOD_DATA.version,
    };

    try {
        if (typeof Player.ExtensionSettings.DOGS === "string") {
            const data = LZString.decompressFromBase64(Player.ExtensionSettings.DOGS);
            if (data) modStorage = JSON.parse(data);
        }
    } catch (error) {
        logger.error("Failed to initialize storage:", error);
    } finally {
        modStorage ??= defaults;
    }

    for (const key in defaults) {
        // @ts-expect-error Make sure we get defaults if the key ends up missing
        modStorage[key] ??= defaults[key];
    }

    migrateModStorage();
    if (ServerPlayerIsInChatRoom()) {
        messagesManager.sendPacket("syncStorage", {
            storage: buildPublicSyncStorage(),
        });
    }

    messagesManager.onPacket("syncStorage", (data, sender) => {
        const sanitized = sanitizeIncomingModStorage(data?.storage);
        if (!sanitized) return;
        if (!sender.DOGS) {
            messagesManager.sendPacket("syncStorage", {
                storage: buildPublicSyncStorage()
            }, sender.MemberNumber);
        }
        sender.DOGS = sanitized;
        applyReceivedLockFlags(sender, sanitized);
    });

    safeHookOptional("ChatRoomSync", HookPriority.OBSERVE, (args, next) => {
        const ret = next(args);
        messagesManager.sendPacket("syncStorage", {
            storage: buildPublicSyncStorage(),
        });
        return ret;
    });
}

function migrateModStorage(): void {
    if (typeof modStorage.deviousPadlock.itemGroups === "object") {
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
    if (Array.isArray(modStorage.deviousPadlock.profiles)) {
        modStorage.deviousPadlock.profiles.forEach((profile, index) => {
            const legacyBlockedCommands = (profile as unknown as Record<string, unknown>).blockedCommands;
            if (Array.isArray(legacyBlockedCommands)) {
                delete (profile as unknown as Record<string, unknown>).blockedCommands;
            }
            profile.name = sanitizePlainText(profile.name, MAX_PROFILE_NAME_LENGTH) || `Profile ${index + 1}`;
            migrateLegacyPadlockConfig(profile as Record<string, any>);
        });
    }
    if (Array.isArray(modStorage.deviousPadlock.synced)) {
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
    if (typeof modStorage.remoteControl.permission === "number") {
        //@ts-ignore
        modStorage.remoteControl.connectMinimumRole = modStorage.remoteControl.permission;
        //@ts-ignore
        delete modStorage.remoteControl.permission;
    }
    //@ts-ignore
    if (typeof modStorage.deviousPadlock.permission === "number") {
        //@ts-ignore
        modStorage.deviousPadlock.putMinimumRole = modStorage.deviousPadlock.permission;
        //@ts-ignore
        delete modStorage.deviousPadlock.permission;
    }
    enforceImmersiveSettings();
    syncStorage();
}

export function syncStorage(): void {
    if (typeof modStorage !== "object") return;
    Player.ExtensionSettings.DOGS = LZString.compressToBase64(JSON.stringify(modStorage));
    ServerPlayerExtensionSettingsSync("DOGS");
    if (ServerPlayerIsInChatRoom()) {
        messagesManager.sendPacket("syncStorage", {
            storage: buildPublicSyncStorage(),
        });
    }
}
