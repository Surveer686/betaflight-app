<template>
    <UAlert
        v-if="fcStore.unsavedFailedWrite"
        class="failed-save-notice"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        role="alert"
        :title="i18n.getMessage('failedSaveNoticeTitle')"
        :description="i18n.getMessage('failedSaveNoticeText')"
        :actions="actions"
    />
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { ButtonProps } from "@nuxt/ui";
import { i18n } from "@/js/localization";
import { useFlightControllerStore } from "@/stores/fc";
import { useReboot } from "@/composables/useReboot";

// Shown while a save on this connection failed after it may have reached the FC (#5974). The
// reboot sends no EEPROM write, so the FC drops every unsaved write and runs what the EEPROM
// holds; the reconnect resets the FC state, which hides the notice.
const fcStore = useFlightControllerStore();
const { reboot } = useReboot();

const actions = computed<ButtonProps[]>(() => [
    {
        label: i18n.getMessage("failedSaveNoticeReboot"),
        color: "warning",
        variant: "solid",
        onClick: () => {
            reboot();
        },
    },
]);
</script>

<style lang="less">
.failed-save-notice {
    position: sticky;
    top: 0;
    z-index: 10;
    margin-bottom: 0.5rem;
}
</style>
