import { IsAssetGroupItemName } from "zois-core/validation";

export type PutDeviousPadlockMessage = PutDeviousPadlockMessageDto;

export class PutDeviousPadlockMessageDto {
    @IsAssetGroupItemName()
    groupName!: AssetGroupItemName;
}