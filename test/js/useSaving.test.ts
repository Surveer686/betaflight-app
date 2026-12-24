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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import { useSaving, withSaveFailureMessage } from "../../src/composables/useSaving";
import { useFlightControllerStore } from "../../src/stores/fc";
import { useDialogStore } from "../../src/stores/dialog";
import { useConnectionStore } from "../../src/stores/connection";
import { MspCancelledError } from "../../src/js/msp/mspErrors";
import { gui_log } from "../../src/js/gui_log";

vi.mock("../../src/js/gui_log", () => ({ gui_log: vi.fn() }));
vi.mock("../../src/js/localization", () => ({
    i18n: { getMessage: vi.fn((key) => `t:${key}`) },
}));

describe("useSaving", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    afterEach(() => {
        vi.clearAllMocks();
        vi.restoreAllMocks();
    });

    it("sets isSaving true while running and false after completion", async () => {
        const { isSaving, runSave } = useSaving();
        expect(isSaving.value).toBe(false);

        let resolveFn!: () => void;
        const fn = vi.fn(() => new Promise<void>((resolve) => (resolveFn = resolve)));

        const pending = runSave(fn);
        expect(isSaving.value).toBe(true);

        resolveFn();
        await pending;

        expect(fn).toHaveBeenCalledTimes(1);
        expect(isSaving.value).toBe(false);
    });

    it("resolves true when the save completes and false when it fails or is cancelled", async () => {
        const { runSave } = useSaving();

        await expect(runSave(async () => {})).resolves.toBe(true);
        await expect(
            runSave(async () => {
                throw new Error("boom");
            }),
        ).resolves.toBe(false);
        // A reboot clears the failed-save mark; without it the next save would wait for a confirmation.
        useFlightControllerStore().resetState();
        await expect(
            runSave(async () => {
                throw new MspCancelledError("cancelled");
            }),
        ).resolves.toBe(false);
    });

    it("blocks re-entry while a save is in progress", async () => {
        const { isSaving, runSave } = useSaving();

        let resolveFirst!: () => void;
        const first = vi.fn(() => new Promise<void>((resolve) => (resolveFirst = resolve)));
        const second = vi.fn<() => Promise<void>>().mockResolvedValue();

        const pending = runSave(first);
        expect(isSaving.value).toBe(true);

        await runSave(second);
        expect(second).not.toHaveBeenCalled();

        resolveFirst();
        await pending;
        expect(isSaving.value).toBe(false);
    });

    it("surfaces a genuine failure to the user and the console, then resets isSaving", async () => {
        const { isSaving, runSave } = useSaving();
        const error = new Error("boom");
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});

        await runSave(() => Promise.reject(error));

        expect(spy).toHaveBeenCalledWith("Save failed:", error);
        expect(gui_log).toHaveBeenCalledTimes(1);
        expect(gui_log).toHaveBeenCalledWith("t:configurationSaveFailed");
        expect(isSaving.value).toBe(false);
    });

    it("still notifies the user when an onError follow-up is given, and runs it afterwards", async () => {
        const { isSaving, runSave } = useSaving();
        const error = new Error("boom");
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        const onError = vi.fn(() => {
            // by the time the tab-specific follow-up runs, the shared notification is already out
            expect(gui_log).toHaveBeenCalledWith("t:configurationSaveFailed");
        });

        await runSave(() => Promise.reject(error), { onError });

        expect(onError).toHaveBeenCalledWith(error);
        expect(spy).toHaveBeenCalledWith("Save failed:", error);
        expect(gui_log).toHaveBeenCalledTimes(1);
        expect(isSaving.value).toBe(false);
    });

    it("swallows a benign MSP cancellation without notifying anyone", async () => {
        const { isSaving, runSave } = useSaving();
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        const onError = vi.fn();

        await runSave(() => Promise.reject(new MspCancelledError()), { onError });

        expect(onError).not.toHaveBeenCalled();
        expect(gui_log).not.toHaveBeenCalled();
        expect(spy).not.toHaveBeenCalled();
        expect(isSaving.value).toBe(false);
    });

    describe("withSaveFailureMessage", () => {
        it("shows the step's own message in place of the generic one, still exactly once", async () => {
            const { runSave } = useSaving();
            const error = new Error("port refused");
            const spy = vi.spyOn(console, "error").mockImplementation(() => {});

            await runSave(() => Promise.reject(withSaveFailureMessage(error, "Could not set the port")));

            expect(gui_log).toHaveBeenCalledTimes(1);
            expect(gui_log).toHaveBeenCalledWith("Could not set the port");
            expect(gui_log).not.toHaveBeenCalledWith("t:configurationSaveFailed");
            expect(spy).toHaveBeenCalledWith("Save failed:", error);
        });

        it("keeps the innermost message when an outer step tags the same error again", () => {
            const error = new Error("boom");

            withSaveFailureMessage(error, "inner step");
            const tagged = withSaveFailureMessage(error, "outer step");

            expect(tagged).toBe(error);
            expect(tagged.saveFailureMessage).toBe("inner step");
        });

        it("tags the error in place, so a tagged cancellation is still recognised and stays silent", async () => {
            const { runSave } = useSaving();
            const spy = vi.spyOn(console, "error").mockImplementation(() => {});
            const cancelled = new MspCancelledError();

            expect(withSaveFailureMessage(cancelled, "Could not set the port")).toBe(cancelled);
            await runSave(() => Promise.reject(cancelled));

            expect(gui_log).not.toHaveBeenCalled();
            expect(spy).not.toHaveBeenCalled();
        });

        it("wraps a primitive throw so the message still reaches the user", async () => {
            const { runSave } = useSaving();
            vi.spyOn(console, "error").mockImplementation(() => {});

            const tagged = withSaveFailureMessage("boom", "Could not set the port");
            await runSave(() => Promise.reject(tagged));

            expect(tagged).toBeInstanceOf(Error);
            expect(tagged.cause).toBe("boom");
            expect(gui_log).toHaveBeenCalledWith("Could not set the port");
        });
    });
    describe("a save that failed after it may have reached the FC (#5974)", () => {
        /** Answer the question runSave opened, the way a click on its button would. */
        function answer(button: "yes" | "no") {
            const dialog = useDialogStore().activeDialog;
            expect(dialog?.type).toBe("YesNoDialog");
            (dialog!.listeners[button] as () => void)();
        }

        /** Let runSave reach the point where it waits for the answer. */
        async function settle() {
            await nextTick();
            await Promise.resolve();
        }

        beforeEach(() => {
            vi.spyOn(console, "error").mockImplementation(() => {});
            useConnectionStore().connectedTo = "COM3";
        });

        it("marks the connection on a genuine failure", async () => {
            const { runSave } = useSaving();

            await runSave(() => Promise.reject(new Error("port refused")));

            expect(useFlightControllerStore().unsavedFailedWrite).toBe(true);
        });

        it("does not mark the connection on an MSP cancellation or a completed save", async () => {
            const { runSave } = useSaving();

            await runSave(() => Promise.reject(new MspCancelledError()));
            await runSave(async () => {});

            expect(useFlightControllerStore().unsavedFailedWrite).toBe(false);
        });

        it("marks the connection from any tab's save, since the FC RAM is shared", async () => {
            const sensors = useSaving();
            const pidTuning = useSaving();

            await sensors.runSave(() => Promise.reject(new Error("boom")));
            const next = vi.fn<() => Promise<void>>().mockResolvedValue();
            const pending = pidTuning.runSave(next);
            await settle();

            expect(useDialogStore().activeDialog?.type).toBe("YesNoDialog");
            expect(next).not.toHaveBeenCalled();
            answer("no");
            await pending;
        });

        it("does not start the save when the user declines, and frees the save lock", async () => {
            useFlightControllerStore().unsavedFailedWrite = true;
            const { isSaving, runSave } = useSaving();
            const fn = vi.fn<() => Promise<void>>().mockResolvedValue();

            const pending = runSave(fn);
            await settle();
            expect(isSaving.value).toBe(true);
            answer("no");

            await expect(pending).resolves.toBe(false);
            expect(fn).not.toHaveBeenCalled();
            expect(isSaving.value).toBe(false);
            expect(useFlightControllerStore().unsavedFailedWrite).toBe(true);
            expect(useDialogStore().activeDialog).toBeNull();
        });

        it("runs the save when the user confirms", async () => {
            useFlightControllerStore().unsavedFailedWrite = true;
            const { runSave } = useSaving();
            const fn = vi.fn<() => Promise<void>>().mockResolvedValue();

            const pending = runSave(fn);
            await settle();
            answer("yes");

            await expect(pending).resolves.toBe(true);
            expect(fn).toHaveBeenCalledTimes(1);
        });

        it("asks once when Save is pressed again while the question is open", async () => {
            useFlightControllerStore().unsavedFailedWrite = true;
            const dialogStore = useDialogStore();
            const openSpy = vi.spyOn(dialogStore, "open");
            const { runSave } = useSaving();
            const fn = vi.fn<() => Promise<void>>().mockResolvedValue();

            const first = runSave(fn);
            await settle();
            await expect(runSave(fn)).resolves.toBe(false);
            answer("yes");
            await first;

            expect(openSpy).toHaveBeenCalledTimes(1);
            expect(fn).toHaveBeenCalledTimes(1);
        });

        it("gives up without saving when the connection resets while the question is open", async () => {
            const fcStore = useFlightControllerStore();
            fcStore.unsavedFailedWrite = true;
            const { isSaving, runSave } = useSaving();
            const fn = vi.fn<() => Promise<void>>().mockResolvedValue();

            const pending = runSave(fn);
            await settle();
            fcStore.resetState();

            await expect(pending).resolves.toBe(false);
            expect(fn).not.toHaveBeenCalled();
            expect(isSaving.value).toBe(false);
            expect(useDialogStore().activeDialog).toBeNull();
        });

        it("leaves a dialog that replaced the question open when the connection resets", async () => {
            const fcStore = useFlightControllerStore();
            const dialogStore = useDialogStore();
            fcStore.unsavedFailedWrite = true;
            const { runSave } = useSaving();

            const pending = runSave(vi.fn<() => Promise<void>>().mockResolvedValue());
            await settle();
            dialogStore.open("RebootDialog");
            fcStore.resetState();

            await expect(pending).resolves.toBe(false);
            expect(dialogStore.activeDialog?.type).toBe("RebootDialog");
        });

        it("gives up without saving, and keeps the new dialog, when another dialog replaces the question", async () => {
            useFlightControllerStore().unsavedFailedWrite = true;
            const dialogStore = useDialogStore();
            const { isSaving, runSave } = useSaving();
            const fn = vi.fn<() => Promise<void>>().mockResolvedValue();

            const pending = runSave(fn);
            await settle();
            // The CLI panel (Ctrl+I) opens like this, without a connection reset.
            dialogStore.open("InteractiveDialog");

            await expect(pending).resolves.toBe(false);
            expect(fn).not.toHaveBeenCalled();
            expect(isSaving.value).toBe(false);
            expect(dialogStore.activeDialog?.type).toBe("InteractiveDialog");
            expect(useFlightControllerStore().unsavedFailedWrite).toBe(true);
        });

        it("gives up without saving when something else closes the question", async () => {
            useFlightControllerStore().unsavedFailedWrite = true;
            const { isSaving, runSave } = useSaving();
            const fn = vi.fn<() => Promise<void>>().mockResolvedValue();

            const pending = runSave(fn);
            await settle();
            useDialogStore().close();

            await expect(pending).resolves.toBe(false);
            expect(fn).not.toHaveBeenCalled();
            expect(isSaving.value).toBe(false);
        });

        it("does not mark a connection that the failure already tore down", async () => {
            const fcStore = useFlightControllerStore();
            const connectionStore = useConnectionStore();
            const { runSave } = useSaving();

            // A dead-link timeout: the teardown resets the FC state and drops the link before
            // the rejected MSP request reaches runSave.
            await runSave(async () => {
                fcStore.resetState();
                connectionStore.connectedTo = false;
                throw new Error("MSP timeout");
            });

            expect(fcStore.unsavedFailedWrite).toBe(false);
        });

        it("is cleared by the FC state reset a disconnect or reboot runs", () => {
            const fcStore = useFlightControllerStore();
            fcStore.unsavedFailedWrite = true;

            fcStore.resetState();

            expect(fcStore.unsavedFailedWrite).toBe(false);
        });
    });
});
