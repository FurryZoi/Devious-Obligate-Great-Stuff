export const MOD_VERSION = "Experimental 1.05-beta";
export const MIN_RECOMMENDED_DOGS_VERSION = { major: 1, minor: 2 } as const;
export const GITHUB_REPO_URL = "https://github.com/AdyaAagni/Devious-Obligate-Great-Stuff";
export const KNOWN_CHEAT_COMMANDS = [
    "/release", "/totalrelease", "/quit", "/leave", "/exit", "/wardrobe", "/boost", "/infolock",
    "/removecollar", "/resetdifficulty", "/safeworditem", "/solidity", "/unlock", "/untie",
    // Additional cheat / escape commands used by mods like BCC, UltraBC, etc.
    "/free", "/freeme", "/unrestrain", "/unbind", "/unleash", "/unleashme",
    "/strip", "/naked", "/undress", "/appearance", "/clear", "/clearlocks", "/clearitems", "/removeall", "/removeitem",
    "/bcc", "/ubc", "/ultrabc", "/cheat", "/escape", "/hack", "/break", "/picklock", "/lockpick",
    "/openlock", "/forcelock", "/forceunlock", "/removelocks", "/unlockall", "/releaseall",
    "/leaveroom", "/forceleave", "/kickself", "/rejoin", "/lobby", "/mainhall", "/disconnect",
    "/tp", "/teleport", "/join", "/joinroom", "/goto", "/room"
];
export const DEVIOUS_PADLOCK_ITEM_PROPERTIES_TO_COMPARE: (keyof ItemProperties)[] = [
    "TypeRecord", "LockMemberName", "OverridePriority", "PunishOrgasm", "PunishStandup", "PunishStruggle",
    "PunishStruggleOther", "ShockLevel", "ShowText", "TriggerValues", "InflateLevel", "Intensity"
];
export const DEVIOUS_PADLOCK_MAX_TRIGGER_COUNT = 12;
export const DEVIOUS_PADLOCK_MINIMUM_FIRST_TRIGGER_INTERVAL = 1000 * 20;
export const DEVIOUS_PADLOCK_COOLDOWN_TIME = 1000 * 60 * 2;
export const CRAFTING_PARTIAL_KEYS = [
    "Name",
    "MemberName",
    "MemberNumber",
    "Description",
    "Effects",
    "Private",
] as const;
