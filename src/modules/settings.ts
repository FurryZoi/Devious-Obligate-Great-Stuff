import slaveryImage from "images/slavery.png";
import { MainSubscreen } from "subscreens/main";
import { MOD_DATA } from "zois-core";
import { BaseModule, LoadingStrategy, ModuleContext, ModuleLoadingStrategy } from "zois-core/modules";
import { getCurrentSubscreen, setSubscreen } from "zois-core/ui";


@LoadingStrategy(ModuleLoadingStrategy.AFTER_LOGIN)
export class SettingsModule extends BaseModule {
	public onLoad(context: ModuleContext): void {
		PreferenceRegisterExtensionSetting({
			Identifier: MOD_DATA.name,
			ButtonText: "DOGS Settings",
			Image: slaveryImage,
			click: () => {
				getCurrentSubscreen()?.click();
			},
			run: () => {
				getCurrentSubscreen()?.run();
			},
			resize: () => {
				getCurrentSubscreen()?.resize();
			},
			exit: () => false,
			load: () => {
				setSubscreen(new MainSubscreen());
			}
		});
	}

	public onUnload(): void {
		delete PreferenceExtensionsSettings[MOD_DATA.name];
	}
}

export const settingsModule = new SettingsModule();