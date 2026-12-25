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

import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFlightControllerStore } from "../../src/stores/fc";
import { useConnectionStore } from "../../src/stores/connection";

const reboot = vi.fn();
const tabSwitchCleanup = vi.fn<(callback: () => void) => void>();
vi.mock("../../src/composables/useReboot", () => ({ useReboot: () => ({ reboot }) }));
vi.mock("../../src/js/tab_adapters", () => ({
    tabSwitchCleanup: (callback: () => void) => tabSwitchCleanup(callback),
}));
// The language is a ref, as in i18next-vue, so a test can switch it under a mounted notice.
const { language } = await vi.hoisted(async () => {
    const { ref } = await import("vue");
    return { language: ref("t") };
});
vi.mock("i18next-vue", () => ({ useTranslation: () => ({ t: (key: string) => `${language.value}:${key}` }) }));

import FailedSaveNotice from "../../src/components/save-notice/FailedSaveNotice.vue";

function mountNotice() {
    return mount(FailedSaveNotice);
}

describe("FailedSaveNotice", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        vi.clearAllMocks();
        language.value = "t";
    });

    it("stays hidden while no save failed on this connection", () => {
        expect(mountNotice().find(".failed-save-notice").exists()).toBe(false);
    });

    it("appears when a save fails and goes away when the reconnect resets the FC state", async () => {
        const fcStore = useFlightControllerStore();
        const wrapper = mountNotice();

        fcStore.unsavedFailedWrite = true;
        await nextTick();
        expect(wrapper.text()).toContain("t:failedSaveNoticeText");

        fcStore.resetState();
        await nextTick();
        expect(wrapper.find(".failed-save-notice").exists()).toBe(false);
    });

    it("stays hidden while the port is in CLI mode, where the FC ignores MSP_REBOOT", async () => {
        const connectionStore = useConnectionStore();
        useFlightControllerStore().unsavedFailedWrite = true;
        connectionStore.cliActive = true;
        const wrapper = mountNotice();
        expect(wrapper.find(".failed-save-notice").exists()).toBe(false);

        connectionStore.cliActive = false;
        await nextTick();
        expect(wrapper.find(".failed-save-notice").exists()).toBe(true);
    });

    it("reboots only once the active tab has finished its cleanup", async () => {
        useFlightControllerStore().unsavedFailedWrite = true;
        const wrapper = mountNotice();

        const button = wrapper.find("button");
        expect(button.text()).toBe("t:failedSaveNoticeReboot");
        await button.trigger("click");

        expect(tabSwitchCleanup).toHaveBeenCalledTimes(1);
        expect(reboot).not.toHaveBeenCalled();

        tabSwitchCleanup.mock.calls[0][0]();
        expect(reboot).toHaveBeenCalledTimes(1);
    });

    it("follows a language change while it is showing", async () => {
        useFlightControllerStore().unsavedFailedWrite = true;
        const wrapper = mountNotice();

        language.value = "de";
        await nextTick();

        expect(wrapper.text()).toContain("de:failedSaveNoticeTitle");
        expect(wrapper.text()).toContain("de:failedSaveNoticeText");
        expect(wrapper.find("button").text()).toBe("de:failedSaveNoticeReboot");
    });
});
