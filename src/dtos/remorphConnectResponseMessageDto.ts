import { ConnectionRejectReason, AllowedActions } from "modules/remorph";
import { isArray, isEnum, isNumber, IsObject, IsString, isString, ValidateIf, ValidateWith } from "zois-core/validation";

export type RemorphConnectResponseMessage =
    | {
        bundle: ServerAccountDataSynced
        allowedActions: AllowedActions
        rejectReason?: undefined
    }
    | {
        rejectReason: ConnectionRejectReason;
    };

export class RemorphConnectResponseMessageDto {
    @ValidateIf((obj: RemorphConnectResponseMessageDto) => obj.rejectReason === undefined)
    @IsObject()
    @ValidateWith((obj) => {
        const bundle = obj.bundle;
        return isString(bundle?.ID) && isString(bundle?.Name) && isNumber(bundle?.MemberNumber) && isArray(bundle?.Appearance)
    })
    bundle?: ServerAccountDataSynced;

    @ValidateIf((obj: RemorphConnectResponseMessageDto) => obj.rejectReason === undefined)
    @IsObject()
    @ValidateWith((obj) => {
        return (
            typeof obj.allowedActions?.useRemotes === "boolean" &&
            typeof obj.allowedActions?.changeItems === "boolean" &&
            typeof obj.allowedActions?.importOutfitFromCode === "boolean"
        );
    })
    allowedActions?: AllowedActions;

    @ValidateIf((obj: RemorphConnectResponseMessageDto) => obj.rejectReason !== undefined)
    @IsString()
    @ValidateWith((obj) => isEnum(obj.rejectReason, ConnectionRejectReason))
    rejectReason?: ConnectionRejectReason;
}