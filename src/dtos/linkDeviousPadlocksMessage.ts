import { IsArray, IsString, ValidateWith } from "zois-core/validation";

export class LinkDeviousPadlocksMessageDto {
    @IsString()
    @ValidateWith((dto) => {
        const group = AssetGroupGet("Female3DCG", dto.sourceGroupName);
        return !!group && group.IsItem();
    })
    sourceGroupName!: AssetGroupItemName;

    @IsArray()
    @ValidateWith((dto) => Array.isArray(dto.groupNames) && dto.groupNames.every((name) => {
        const group = AssetGroupGet("Female3DCG", name);
        return !!group && group.IsItem();
    }))
    groupNames!: AssetGroupItemName[];
}
