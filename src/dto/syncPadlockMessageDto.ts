import { DeviousPadlockUpdateData } from "src/modules/deviousPadlock";
import { IsArray, Type, ValidateNested, ValidateWith, } from "zois-core/validation";
import { PadlockConfigDto } from "./updatePadlockMessageDto";

export class SyncPadlockMessageDto {
    @Type(() => PadlockConfigDto)
    @ValidateNested()
    settings!: DeviousPadlockUpdateData;

    @IsArray()
    @ValidateWith((obj) => {
        return obj.groupNames.every((name) => {
            const g = AssetGroupGet("Female3DCG", name);
            return !!g && g.IsItem();
        });
    })
    groupNames!: AssetGroupItemName[];
}