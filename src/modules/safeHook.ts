import { hookFunction, HookPriority } from "zois-core/patching";
import { logger } from "zois-core/logging";

/**
 * Resolves a global function on window, including dot-separated paths
 * such as "ElementButton.CreateForAsset".
 */
function resolveGlobalFunction(path: string): unknown {
    const parts = path.split(".");
    let current: unknown = window;
    for (const part of parts) {
        if (current == null || (typeof current !== "object" && typeof current !== "function")) {
            return undefined;
        }
        current = (current as Record<string, unknown>)[part];
    }
    return current;
}

/**
 * Safely registers a bcModSdk hook only if the target function exists.
 * Prevents future Bondage Club updates from aborting DOGS initialization
 * if an internal UI helper is renamed or removed.
 */
export function safeHookOptional(
    fnName: string,
    priority: HookPriority,
    callback: (args: any[], next: (args: any[]) => any) => any
): void {
    try {
        if (typeof resolveGlobalFunction(fnName) !== "function") {
            logger.warn(`Optional hook target not found, skipping: ${fnName}`);
            return;
        }
        hookFunction(fnName as Parameters<typeof hookFunction>[0], priority, callback as never);
    } catch (error) {
        logger.warn(`Optional hook failed for ${fnName}:`, error);
    }
}
