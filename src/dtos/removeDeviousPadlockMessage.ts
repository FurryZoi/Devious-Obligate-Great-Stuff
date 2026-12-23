import { IsAssetGroupItemName, IsString } from "zois-core/validation";

export class RemoveDeviousPadlockMessageDto {
    @IsString()
    combination!: string;

    @IsAssetGroupItemName()
    groupName!: AssetGroupItemName;
}