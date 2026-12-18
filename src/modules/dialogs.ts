import { MOD_DATA } from "zois-core";
import { HookPriority } from "zois-core/patching";
import { safeHookOptional } from "./safeHook";
import { modStorage, syncStorage } from "./storage";
import { getPadlocksAmount, isDeviousLock, runDogsInternalAction } from "./deviousPadlock";

export function loadDialogs() {
    safeHookOptional("CharacterBuildDialog", HookPriority.OBSERVE, (args, next) => {
        if (args[0].AccountName !== "NPC_MagicSchoolLaboratory_Teacher") return next(args);
        next(args);
        const price = getPadlocksAmount(Player) * 750;
        args[0].Dialog.unshift(
            {
                Stage: "0",
                NextStage: `${MOD_DATA.name}_MagicSchoolLaboratoryTeacherRescue`,
                Option: "Can you help me with Devious Padlock?",
                Result: "(She giggles.) I see you are in trouble. I can remove this padlock using my magic at the rate of 1 padlock for 750 dollars. (She winks.)",
                Group: null,
                Prerequisite: `${MOD_DATA.name}_PlayerCanBeRescued`,
                Trait: null,
                Function: null,
            },
            {
                Stage: `${MOD_DATA.name}_MagicSchoolLaboratoryTeacherRescue`,
                NextStage: "0",
                Option: `Pay ${price}$`,
                Result: "(She casts a spell and the devious padlocks disappears.) There you go! Be more careful next time, okay?",
                Group: null,
                Prerequisite: `${MOD_DATA.name}_PlayerHasMoney`,
                Trait: null,
                Function: `${MOD_DATA.name}_StartRescue`,
            },
            {
                Stage: `${MOD_DATA.name}_MagicSchoolLaboratoryTeacherRescue`,
                NextStage: "0",
                Option: "I don't have that much money.",
                Result: "Not my problem, come back when you have enough money.",
                Group: null,
                Prerequisite: null,
                Trait: null,
                Function: null,
            }
        );
    });

    safeHookOptional("DialogPrerequisite", HookPriority.OBSERVE, (args, next) => {
        if (!args[0]?.Prerequisite?.startsWith(`${MOD_DATA.name}_`)) return next(args);
        switch (args[0].Prerequisite.replace(`${MOD_DATA.name}_`, "")) {
            case "PlayerHasMoney": {
                const price = getPadlocksAmount(Player) * 750;
                return Player.Money >= price;
            }
            case "PlayerCanBeRescued": {
                if (!modStorage.deviousPadlock.itemGroups) return false;
                return Object.values(modStorage.deviousPadlock.itemGroups).length > 0 && Player.GetDifficulty() < 2;
            }
            default:
                return next(args);
        }
    });

    safeHookOptional("CommonDynamicFunctionParams", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
        if (!args[0]?.startsWith(`${MOD_DATA.name}_`)) return next(args);
        if (CurrentCharacter?.ID !== MagicSchoolLaboratoryTeacher?.ID) return next(args);
        switch (args[0].replace(`${MOD_DATA.name}_`, "")) {
            case "StartRescue": {
                // Capture price and locked items BEFORE clearing modStorage so items without IsDeviousLock flag are still unlocked
                const price = getPadlocksAmount(Player) * 750;
                const itemsToUnlock = Player.Appearance.filter((item) => isDeviousLock(item, Player));

                delete modStorage.deviousPadlock.itemGroups;
                delete modStorage.deviousPadlock.synced;

                runDogsInternalAction(() => {
                    for (const item of itemsToUnlock) {
                        if (item.Property) {
                            delete item.Property.IsDeviousLock;
                            delete (item.Property as Record<string, unknown>).HonestLock;
                        }
                        InventoryUnlock(Player, item);
                    }
                    CharacterRefresh(Player, false);
                });

                DialogChangeMoney(price * -1);
                ServerPlayerSync();
                ServerPlayerAppearanceSync();
                syncStorage();
                break;
            }
        }
    });

    // Every time MagicSchoolLaboratory loads we reload dialog
    safeHookOptional("MagicSchoolLaboratoryLoad", HookPriority.OVERRIDE_BEHAVIOR, (args, next) => {
        if (MagicSchoolLaboratoryTeacher) {
            CharacterLoadCSVDialog(MagicSchoolLaboratoryTeacher);
        }
        return next(args);
    });
}
