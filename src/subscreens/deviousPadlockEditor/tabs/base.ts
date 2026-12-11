import { DeviousPadlockEditorSubscreen } from "subscreens/deviousPadlockEditor";


export abstract class BaseDeviousPadlockEditorTab {
    public abstract get name(): string;
    public abstract load(): void;
    public abstract run(): void;
    public abstract unload(): void;

    constructor(protected subscreen: DeviousPadlockEditorSubscreen) { }
}