<!--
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
-->
<template>
    <UAlert
        v-if="fcStore.unsavedFailedWrite && !connectionStore.cliActive"
        class="failed-save-notice"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        role="alert"
        :title="t('failedSaveNoticeTitle')"
        :description="t('failedSaveNoticeText')"
        :actions="actions"
    />
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { ButtonProps } from "@nuxt/ui";
import { useTranslation } from "i18next-vue";
import { useFlightControllerStore } from "@/stores/fc";
import { useConnectionStore } from "@/stores/connection";
import { useReboot } from "@/composables/useReboot";
import { tabSwitchCleanup } from "@/js/tab_adapters";

// Shown while a save on this connection failed after it may have reached the FC (#5974). The
// reboot sends no EEPROM write, so the FC drops every unsaved write and runs what the EEPROM
// holds; the reconnect resets the FC state, which hides the notice. Hidden on the CLI tab: the
// FC ignores MSP_REBOOT in CLI mode, and leaving that tab reboots it anyway.
const fcStore = useFlightControllerStore();
const connectionStore = useConnectionStore();
const { reboot } = useReboot();
const { t } = useTranslation();

const actions = computed<ButtonProps[]>(() => [
    {
        label: t("failedSaveNoticeReboot"),
        color: "warning",
        variant: "solid",
        onClick: () => {
            tabSwitchCleanup(() => reboot());
        },
    },
]);
</script>

<style lang="less">
.failed-save-notice {
    margin-bottom: 0.5rem;
}
</style>
