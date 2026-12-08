<script setup lang="ts">
import { ref } from "vue";
import type { UiOptionItem, UiOptionsPayload } from "../types/chat";

const props = defineProps<{
  payload: UiOptionsPayload;
  locked: boolean;
  selectedIds: string[];
}>();

const emit = defineEmits<{
  submit: [selectedItems: UiOptionItem[]];
}>();

const checkedIds = ref<string[]>([]);

function isSelected(id: string): boolean {
  if (props.locked) {
    return props.selectedIds.includes(id);
  }
  return checkedIds.value.includes(id);
}

function handleOptionClick(option: UiOptionItem): void {
  if (props.locked) return;

  if (props.payload.selectionMode === "single") {
    emit("submit", [option]);
    return;
  }

  const exists = checkedIds.value.includes(option.id);
  if (exists) {
    checkedIds.value = checkedIds.value.filter((item) => item !== option.id);
  } else {
    checkedIds.value = [...checkedIds.value, option.id];
  }
}

function handleMultipleConfirm(): void {
  if (props.locked || checkedIds.value.length === 0) return;
  const chosen = props.payload.options.filter((item) =>
    checkedIds.value.includes(item.id)
  );
  if (chosen.length > 0) {
    emit("submit", chosen);
  }
}
</script>

<template>
  <div class="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
    <div class="mb-2.5 flex items-center justify-between gap-2">
      <p class="text-sm font-medium text-slate-800">
        {{ payload.prompt }}
      </p>
      <span
        v-if="locked"
        class="shrink-0 rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600"
      >
        已选择
      </span>
    </div>

    <div class="grid gap-2 sm:grid-cols-2">
      <button
        v-for="option in payload.options"
        :key="option.id"
        type="button"
        :disabled="locked"
        class="flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition"
        :class="[
          isSelected(option.id)
            ? 'border-blue-500 bg-blue-50 text-blue-950 ring-1 ring-blue-500'
            : locked
              ? 'cursor-not-allowed border-slate-200 bg-white/60 text-slate-400 opacity-70'
              : 'cursor-pointer border-slate-200 bg-white text-slate-800 hover:border-blue-400 hover:bg-blue-50/40',
        ]"
        @click="handleOptionClick(option)"
      >
        <span class="text-sm font-medium">{{ option.label }}</span>
        <span
          v-if="option.description"
          class="mt-0.5 text-xs leading-relaxed"
          :class="isSelected(option.id) ? 'text-blue-700' : 'text-slate-500'"
        >
          {{ option.description }}
        </span>
      </button>
    </div>

    <div
      v-if="payload.selectionMode === 'multiple' && !locked"
      class="mt-2.5 flex justify-end"
    >
      <button
        type="button"
        :disabled="checkedIds.length === 0"
        class="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        @click="handleMultipleConfirm"
      >
        确认选择（已选 {{ checkedIds.length }} 项）
      </button>
    </div>
  </div>
</template>
