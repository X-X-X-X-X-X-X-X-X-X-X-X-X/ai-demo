<script setup lang="ts">
import type { ToolStatusEvent } from "../types/chat";

defineProps<{
  statuses: ToolStatusEvent[];
}>();
</script>

<template>
  <div v-if="statuses.length > 0" class="mb-2 flex flex-col gap-1.5">
    <div
      v-for="(item, index) in statuses"
      :key="`${item.tool}-${index}`"
      class="inline-flex w-fit items-center gap-2 rounded-lg border px-2.5 py-1 text-xs"
      :class="
        item.status === 'running'
          ? 'border-blue-200 bg-blue-50 text-blue-700'
          : 'border-emerald-200 bg-emerald-50 text-emerald-700'
      "
    >
      <span
        class="h-2 w-2 rounded-full"
        :class="
          item.status === 'running'
            ? 'animate-pulse bg-blue-500'
            : 'bg-emerald-500'
        "
      />
      <span>{{ item.message }}</span>
    </div>
  </div>
</template>
