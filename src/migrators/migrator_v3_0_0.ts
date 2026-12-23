import { modStorage } from "modules/storage";
import { BaseMigrator } from "zois-core/migration";

export class Migrator_v3_0_0 extends BaseMigrator {
    public readonly migrationVersion = "3.0.0";

    public migrate(): void {
        const _modStorage = modStorage as Record<string, any>;
        if (typeof _modStorage.remoteControl?.permission === "number") {
            _modStorage.remoteControl.connectMinimumRole = _modStorage.remoteControl.permission;
            delete _modStorage.remoteControl.permission;
        }
        if (_modStorage.remoteControl !== undefined) {
            _modStorage.remorph ??= {};
            Object.assign(_modStorage.remorph, _modStorage.remoteControl);
            delete _modStorage.remoteControl;
        }
        if (_modStorage.deviousPadlock !== undefined) delete _modStorage.deviousPadlock;
    }
}