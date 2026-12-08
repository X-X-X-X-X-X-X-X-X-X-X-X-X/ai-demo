<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import type { ChatMessage, UiOptionItem } from "../types/chat";
import { renderMarkdownToElement } from "../utils/markdown";
import OptionCard from "./OptionCard.vue";
import ToolStatusBadge from "./ToolStatusBadge.vue";

const props = defineProps<{
  message: ChatMessage;
}>();

const emit = defineEmits<{
  selectOptions: [messageId: string, selectedItems: UiOptionItem[]];
}>();

const markdownRef = ref<HTMLElement | null>(null);

async function syncMarkdown() {
  if (!markdownRef.value) return;
  await renderMarkdownToElement(markdownRef.value, props.message.content);
}

onMounted(() => {
  if (props.message.role === "assistant" && props.message.content) {
    void syncMarkdown();
  }
});

watch(
  () => props.message.content,
  (newVal) => {
    if (props.message.role === "assistant" && newVal) {
      void syncMarkdown();
    }
  }
);
</script>

<template>
  <div
    class="flex w-full"
    :class="message.role === 'user' ? 'justify-end' : 'justify-start'"
  >
    <div
      v-if="message.role === 'user'"
      class="max-w-[82%] rounded-2xl rounded-br-sm bg-blue-600 px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-white shadow-xs"
    >
      {{ message.content }}
    </div>

    <div
      v-else
      class="w-full max-w-[88%] rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-3 shadow-xs"
    >
      <ToolStatusBadge :statuses="message.toolStatuses" />

      <div
        v-if="message.content"
        ref="markdownRef"
        class="markdown-body"
      />

      <div
        v-else-if="message.isStreaming && !message.uiOptions && !message.errorMessage"
        class="flex items-center gap-1.5 py-1 text-xs text-slate-400"
      >
        <span class="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" />
        <span class="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:0.15s]" />
        <span class="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:0.3s]" />
        <span class="ml-1">思考中...</span>
      </div>

      <OptionCard
        v-if="message.uiOptions"
        :payload="message.uiOptions"
        :locked="message.optionsLocked"
        :selected-ids="message.selectedOptionIds"
        @submit="(items) => emit('selectOptions', message.id, items)"
      />

      <p
        v-if="message.errorMessage"
        class="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
      >
        {{ message.errorMessage }}
      </p>
    </div>
  </div>
</template>
