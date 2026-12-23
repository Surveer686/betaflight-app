/*
 * This file is part of Betaflight.
 *
 * Betaflight is free software. You can redistribute this software
 * and/or modify this software under the terms of the GNU General
 * Public License as published by the Free Software Foundation,
 * either version 3 of the License, or (at your option) any later
 * version.
 *
 * Betaflight is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 *
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public
 * License along with this software.
 *
 * If not, see <http://www.gnu.org/licenses/>.
 */

import { ref, toRaw, watch, type Ref } from "vue";
import { isMspCancelled } from "../js/msp/mspErrors";
import { gui_log } from "../js/gui_log";
import { i18n } from "../js/localization";
import { useFlightControllerStore } from "../stores/fc";
import { useDialogStore } from "../stores/dialog";
import { useDialog } from "./useDialog";

/** An error carrying the message runSave shows in place of the generic one. */
export interface SaveFailureTagged {
    saveFailureMessage?: string;
}

/**
 * Attach the message the user should see for this failure and hand the error back for the
 * caller to rethrow. runSave shows it in place of the generic "failed to save configuration",
 * so a step that knows exactly what went wrong (a refused port assignment, say) says so without
 * raising a toast of its own on top of the shared one. The error is tagged, not wrapped, so its
 * type stays visible to isMspCancelled; the innermost message wins because it is the most
 * specific. A primitive throw is wrapped in an Error, since a property cannot be set on it.
 * @param error the caught error, to be rethrown by the caller
 * @param message localised text for the log toast
 */
export function withSaveFailureMessage<T>(
    error: T,
    message: string,
): (T extends object ? T : Error) & SaveFailureTagged {
    const tagged = (
        error !== null && typeof error === "object" ? error : new Error(String(error), { cause: error })
    ) as (T extends object ? T : Error) & SaveFailureTagged;
    tagged.saveFailureMessage ??= message;
    return tagged;
}

function saveFailureMessageOf(error: unknown): string | undefined {
    return error !== null && typeof error === "object" ? (error as SaveFailureTagged).saveFailureMessage : undefined;
}

export interface RunSaveOptions {
    /**
     * Tab-specific follow-up after a genuine failure (re-enabling controls, say); the user has
     * already been notified. Rolling back the FC is not its job: the failed-save notice offers a
     * reboot without saving, which discards every unsaved write (#5974).
     */
    onError?: (error: unknown) => void;
}

/**
 * Ask before a save while an earlier save on this connection failed part-way: the EEPROM write of
 * this save also persists whatever the failed one left in the FC RAM. Resolves false, and closes
 * the question, if the connection resets meanwhile, since the reset ends the risk and a dialog
 * that replaced this one (the reboot dialog) would otherwise leave the save waiting for ever.
 */
function confirmSaveAfterFailedWrite(): Promise<boolean> {
    const fcStore = useFlightControllerStore();
    const dialogStore = useDialogStore();
    return new Promise((resolve) => {
        let stopWatching = () => {};
        const settle = (yes: boolean) => {
            stopWatching();
            resolve(yes);
        };
        useDialog().openYesNo(
            i18n.getMessage("saveAfterFailedWriteTitle"),
            i18n.getMessage("saveAfterFailedWriteText"),
            () => settle(true),
            () => settle(false),
            { yesText: i18n.getMessage("saveAfterFailedWriteConfirm"), destructive: true },
        );
        // Compared by identity: dialog ids come from Date.now(), so a dialog opened in the same
        // millisecond shares the id.
        const question = toRaw(dialogStore.activeDialog);
        stopWatching = watch(
            () => fcStore.unsavedFailedWrite,
            (pending) => {
                if (!pending) {
                    if (question && toRaw(dialogStore.activeDialog) === question) {
                        dialogStore.close();
                    }
                    settle(false);
                }
            },
            { flush: "sync" },
        );
    });
}

export interface Saving {
    isSaving: Ref<boolean>;
    /** Resolves true when the save ran to the end, false when it failed or was cancelled. */
    runSave: (fn: () => Promise<void>, options?: RunSaveOptions) => Promise<boolean>;
}

/**
 * Shared save discipline for the config tabs: owns the `isSaving` flag, prevents concurrent
 * saves, centrally swallows benign MSP cancellations and reports genuine failures to the user,
 * so no tab has to reimplement any of it.
 */
export function useSaving(): Saving {
    const isSaving = ref(false);

    /**
     * Run one save operation while `isSaving` is held true. A benign MspCancelledError
     * (queue cleared by a tab switch / reboot-disconnect) is swallowed silently. Any other
     * error is logged to the console and surfaced to the user once in the log toast — with
     * the step's own words when it was tagged via withSaveFailureMessage, otherwise as the
     * uniform "save failed" message; `onError` then runs for tab-specific follow-up (state
     * rollback, re-enabling controls) — it does not need to log or notify again.
     *
     * A genuine failure also marks the connection as holding unsaved writes (#5974): the FC RAM
     * may hold part of this save while the EEPROM does not. Until a reboot clears the mark, the
     * app shows a notice that offers one, and a later save asks first.
     * @param fn the async save work (marshal + MSP writes + persist)
     * @param options optional tab-specific follow-up
     * @returns true when the save ran to the end; false when it failed, was cancelled, was
     * refused because another save was already running, or the user declined to save over an
     * earlier failed save
     */
    async function runSave(fn: () => Promise<void>, { onError }: RunSaveOptions = {}): Promise<boolean> {
        if (isSaving.value) {
            return false;
        }
        isSaving.value = true;
        const fcStore = useFlightControllerStore();
        try {
            if (fcStore.unsavedFailedWrite && !(await confirmSaveAfterFailedWrite())) {
                return false;
            }
            await fn();
            return true;
        } catch (e) {
            // A tab switch, or the reboot/disconnect that a Save-and-Reboot triggers, clears the
            // MSP queue and cancels the in-flight request. The save itself already went through (or
            // the user navigated away), so this is not a real failure — don't log it or surface a
            // "save failed" notification to the caller.
            if (isMspCancelled(e)) {
                return false;
            }
            // One user-visible failure path for every save flow (#5276): the console keeps the
            // details, the log toast tells the user the configuration did not stick — in the
            // step's own words when it tagged the error, so nothing else needs to toast.
            // Set even when the failure came before the first write: runSave cannot tell, and a
            // needless reboot costs less than persisting writes the user did not confirm.
            fcStore.unsavedFailedWrite = true;
            console.error("Save failed:", e);
            gui_log(saveFailureMessageOf(e) ?? i18n.getMessage("configurationSaveFailed"));
            onError?.(e);
            return false;
        } finally {
            isSaving.value = false;
        }
    }

    return {
        isSaving,
        runSave,
    };
}
