import "reflect-metadata";
import { modStorage, storageModule, syncStorage } from "modules/storage";
import { remorphModule } from "modules/remorph";
import { settingsModule } from "modules/settings";
import { deviousPadlockModule } from "modules/deviousPadlock";
import { isVersionNewer, bootstrap, waitFor, MOD_DATA, ModData } from "zois-core";
import { toastsManager } from "zois-core/toasts";
import { messagesManager } from "zois-core/messaging";
import { version } from "../package.json";
import { DeviousPadlockSubscreen } from "subscreens/deviousPadlock";
import { MainSubscreen } from "subscreens/main";
import { RemorphSubscreen } from "subscreens/remorph";
import { GITHUB_REPO_URL } from "./constants";
import { logger } from "zois-core/logging";
import { getText } from "zois-core/localization";
import { showChangelogModal } from "zois-core/changelogs";
import { Migrator_v3_0_0 } from "./migrators/migrator_v3_0_0";
import changelog from "../changelog.json";

let hasInitialized = false;

bootstrap({
    name: "DOGS",
    fullName: "Devious Obligate Great Stuff",
    key: "DOGS",
    version,
    repository: GITHUB_REPO_URL,
    fontFamily: CommonGetFontName(),
    subscreens: {
        DeviousPadlockSubscreen,
        MainSubscreen,
        RemorphSubscreen
    },
    migrators: {
        Migrator_v3_0_0
    },
    modules: {
        storageModule,
        remorphModule,
        deviousPadlockModule,
        settingsModule
    },
    localization: {
        locales: {
            default: "en",
            supported: ["en", "ru", "fr", "uk"]
        },
        translationsFolderPath: IS_DEV ? `http://localhost:8000/localization` : "https://furryzoi.github.io/Devious-Obligate-Great-Stuff/localization"
    },
    changelog: {
        data: changelog as NonNullable<ModData["changelog"]>["data"]
    },
    onReady: initializeDOGS
});

function initializeDOGS(): void {
    if (hasInitialized) return;
    hasInitialized = true;

    MainSubscreen.initCanvasPreview();
    logger.log(`Ready! v${version}`);
    toastsManager.success({
        title: getText(`toasts.mod_loaded`, { name: "DOGS" }),
        message: `v${version}`,
        duration: 4000
    });

    if (isVersionNewer(MOD_DATA.version, modStorage.version)) {
        waitFor(() => !!document.getElementById("InputChat")).then(() => {
            modStorage.version = version;
            syncStorage();
            const text = document.createElement("p");
            text.style.margin = "0";
            text.textContent = "DOGS was updated, click here to read changelog"
            text.onclick = showChangelogModal;
            messagesManager.sendLocal(text);
        });
    }
}




