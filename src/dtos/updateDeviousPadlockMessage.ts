import { BasePadlock, KeyHolderMinimumRole } from "modules/deviousPadlock";
import type { DeviousPadlockUpdatePayload } from "modules/deviousPadlock";
import { IsArray, IsAssetGroupItemName, IsBoolean, isEnum, IsIn, IsNumber, IsOptional, IsString, Matches, Type, ValidateNested, ValidateWith, } from "zois-core/validation";

class LockCombinationDto {
    @IsIn(["pin-code", "password"])
    type!: "pin-code" | "password";

    @IsString()
    @Matches(/^[a-zA-Z0-9!@#$%^&*]+$/, {
        message: "combination contains invalid characters"
    })
    value!: string;
}

export class DeviousPadlockSettingsDto implements DeviousPadlockUpdatePayload {
    @IsOptional()
    @ValidateWith((dto) => isEnum(dto.baseLock, BasePadlock))
    baseLock?: BasePadlock;

    @IsOptional()
    @ValidateWith((dto) => isEnum(dto.minimumRole, KeyHolderMinimumRole))
    minimumRole?: KeyHolderMinimumRole;

    @IsOptional()
    @IsArray()
    @IsNumber({}, { each: true })
    memberNumbers?: number[];

    @IsOptional()
    @IsString()
    note?: string;

    @IsOptional()
    @IsBoolean()
    preventCheatCommands?: boolean;

    @IsOptional()
    @IsBoolean()
    selfBondage?: boolean;

    @IsOptional()
    @IsBoolean()
    hideUnlockTimer?: boolean;

    @IsOptional()
    @ValidateWith((dto) => {
        if (dto.unlockTimer === null) return true;
        return (
            (dto.unlockTimer?.type === "online" || dto.unlockTimer?.type === "real-time") &&
            typeof dto.unlockTimer.duration === "number" &&
            Number.isFinite(dto.unlockTimer.duration) &&
            dto.unlockTimer.duration > 0
        );
    })
    unlockTimer?: DeviousPadlockUpdatePayload["unlockTimer"];

    @IsOptional()
    @Type(() => LockCombinationDto)
    @ValidateNested()
    lockCombination?: LockCombinationDto | null

    @IsOptional()
    @IsString()
    unlockCombination?: string
}

export class UpdateDeviousPadlockMessageDto {
    @IsAssetGroupItemName()
    groupName!: AssetGroupItemName;

    @Type(() => DeviousPadlockSettingsDto)
    @ValidateNested()
    settings!: DeviousPadlockSettingsDto;
}