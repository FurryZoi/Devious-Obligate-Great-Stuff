import { IsAssetGroupItemName, IsString } from "zois-core/validation";

export class RemovePadlockMessageDto {
    @IsString()
    combination!: string;

    @IsString()
    @IsAssetGroupItemName()
    groupName!: AssetGroupItemName;
}