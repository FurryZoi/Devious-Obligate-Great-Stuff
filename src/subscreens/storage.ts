import { BaseSubscreen } from "zois-core/ui";
import { clearStorage, syncStorage } from "modules/storage";
import { MOD_DATA } from "zois-core";
import { StyleModule } from "zois-core/shard-modules";
import { createElement, Skull } from "lucide";


export class StorageSubscreen extends BaseSubscreen {
    public get name(): string {
        return "Storage";
    }

    private elapsedSeconds = 0;
    private timerInterval: number | null = null;
    private skullIcons: SVGElement[] = [];

    protected onLoad(): void {
        this.elapsedSeconds = 0;
        this.skullIcons = [];

        this.createExtensionsStorageBar({
            x: 200,
            y: 200,
            width: 400,
            height: 700,
            modKey: MOD_DATA.key
        });

        const container = this.createFlexContainer({
            direction: "column",
            gap: 4,
            x: 1000,
            y: 200
        });

        this.createText({
            text: "Permanently delete DOGS data. You will be able to continue using DOGS, but all of your configuration will be reset to default!",
            parent: container,
            width: 800,
            withBackground: true,
            padding: 2
        });

        this.createText({
            text: "This action cannot be undone!",
            color: "red",
            width: 800,
            parent: container,
            modules: {
                base: [
                    new StyleModule({
                        textAlign: "center",
                        fontWeight: "bold"
                    })
                ]
            }
        });

        const skullsContainer = this.createFlexContainer({
            gap: 2,
            alignItems: "center",
            justifyContent: "center",
            width: 800,
            height: 80,
            parent: container
        });

        for (let i = 0; i < 10; i++) {
            const skull = this.createSvg({
                svg: createElement(Skull),
                width: 80,
                height: 80,
                parent: skullsContainer,
                recolor: false,
                modules: {
                    base: [
                        new StyleModule({
                            color: "var(--tmd-element-hover, rgb(177, 177, 177))",
                            transition: "color 0.2s ease"
                        })
                    ]
                }
            });

            this.skullIcons.push(skull);
        }

        const clearDataButton = this.createButton({
            text: "Clear DOGS data",
            width: 800,
            padding: 2,
            parent: container,
            variant: "filled",
            onClick: () => {
                clearStorage();
                syncStorage();
                this.exit();
            },
            isDisabled: () => this.elapsedSeconds < 10
        });

        clearDataButton.disabled = true;
        clearDataButton.classList.add("zcDisabled");

        this.timerInterval = window.setInterval(() => {
            this.elapsedSeconds++;
            this.skullIcons[this.elapsedSeconds - 1].style.color = "var(--tmd-accent, #ff0000)";

            if (this.elapsedSeconds >= 10) {
                if (this.timerInterval !== null) {
                    clearInterval(this.timerInterval);
                    this.timerInterval = null;
                }

                if (clearDataButton) {
                    clearDataButton.disabled = false;
                    clearDataButton.classList.remove("zcDisabled");
                }
            }
        }, 1000);
    }

    protected onUnload(): void {
        if (this.timerInterval !== null) {
            clearInterval(this.timerInterval);
            this.timerInterval = null;
        }

        this.skullIcons = [];
    }
}