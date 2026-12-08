<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from "vue";
import type {
  ChatMessage,
  ChatRequestMessage,
  HealthStatus,
  UiOptionItem,
} from "../types/chat";
import { streamChat } from "../utils/sse";
import MessageItem from "./MessageItem.vue";

const SAMPLE_PROMPTS = [
  {
    tag: "直接文字回答",
    text: "你好，介绍一下你能帮我做什么？",
  },
  {
    tag: "查 FAQ 直接回答",
    text: "人工客服工作时间和发票开具周期是什么？",
  },
  {
    tag: "查库后给出选项",
    text: "我想申请退款，该怎么处理？",
  },
];

const messages = ref<ChatMessage[]>([]);
const inputText = ref("");
const isStreaming = ref(false);
const noticeText = ref("");
const health = ref<HealthStatus | null>(null);

const listContainerRef = ref<HTMLElement | null>(null);
const formRef = ref<HTMLFormElement | null>(null);
let activeAbortController: AbortController | null = null;

function createId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function scrollToBottom(): Promise<void> {
  await nextTick();
  if (listContainerRef.value) {
    listContainerRef.value.scrollTop = listContainerRef.value.scrollHeight;
  }
}

async function fetchHealth(): Promise<void> {
  try {
    const res = await fetch("/api/health");
    if (res.ok) {
      health.value = (await res.json()) as HealthStatus;
    }
  } catch {
    health.value = null;
  }
}

onMounted(() => {
  void fetchHealth();
});

watch(
  () => messages.value.map((m) => `${m.content.length}-${m.toolStatuses.length}-${Boolean(m.uiOptions)}`),
  () => {
    void scrollToBottom();
  }
);

function buildRequestMessages(): ChatRequestMessage[] {
  return messages.value
    .filter((m) => m.content.trim().length > 0)
    .map((m) => ({
      role: m.role,
      content: m.content,
    }));
}

async function sendUserMessage(text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed || isStreaming.value) return;

  noticeText.value = "";

  messages.value.push({
    id: createId(),
    role: "user",
    content: trimmed,
    toolStatuses: [],
    uiOptions: null,
    selectedOptionIds: [],
    optionsLocked: false,
    isStreaming: false,
  });

  const requestMessages = buildRequestMessages();

  const assistantMsg: ChatMessage = {
    id: createId(),
    role: "assistant",
    content: "",
    toolStatuses: [],
    uiOptions: null,
    selectedOptionIds: [],
    optionsLocked: false,
    isStreaming: true,
  };
  messages.value.push(assistantMsg);
  const assistantIndex = messages.value.length - 1;

  isStreaming.value = true;
  activeAbortController = new AbortController();

  try {
    await streamChat(
      requestMessages,
      {
        onToolStatus: (statusEvent) => {
          const target = messages.value[assistantIndex];
          if (!target) return;
          const existingIdx = target.toolStatuses.findIndex(
            (item) => item.tool === statusEvent.tool && item.status === "running"
          );
          if (existingIdx >= 0 && statusEvent.status === "done") {
            target.toolStatuses[existingIdx] = statusEvent;
          } else {
            target.toolStatuses.push(statusEvent);
          }
        },
        onTextDelta: (delta) => {
          const target = messages.value[assistantIndex];
          if (!target) return;
          target.content += delta;
        },
        onUiOptions: (payload) => {
          const target = messages.value[assistantIndex];
          if (!target) return;
          target.uiOptions = payload;
        },
        onDone: () => {
          const target = messages.value[assistantIndex];
          if (target) {
            target.isStreaming = false;
          }
          isStreaming.value = false;
        },
        onError: (errMsg) => {
          const target = messages.value[assistantIndex];
          if (target) {
            target.errorMessage = errMsg;
            target.isStreaming = false;
          }
          isStreaming.value = false;
        },
      },
      activeAbortController.signal
    );
  } catch (error) {
    if ((error as Error).name !== "AbortError") {
      const target = messages.value[assistantIndex];
      if (target) {
        target.errorMessage = "网络连接异常，请检查后端服务是否正常运行";
        target.isStreaming = false;
      }
    }
    isStreaming.value = false;
  } finally {
    activeAbortController = null;
  }
}

function handleSubmit(): void {
  if (!inputText.value.trim() || isStreaming.value) return;
  const text = inputText.value;
  inputText.value = "";
  void sendUserMessage(text);
}

/**
 * IME 安全的 Enter 发送处理：
 * 必须先拦截 Enter 并检查 event.isComposing 与 Safari 兼容回退 event.keyCode === 229，
 * 防止中文/日文输入法选词回车时误发半截文本。
 */
function handleTextareaKeydown(event: KeyboardEvent): void {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();

    if (event.isComposing || event.keyCode === 229) {
      return;
    }

    formRef.value?.requestSubmit();
  }
}

function handleSelectOptions(messageId: string, selectedItems: UiOptionItem[]): void {
  const target = messages.value.find((m) => m.id === messageId);
  if (!target || target.optionsLocked || isStreaming.value) return;

  target.optionsLocked = true;
  target.selectedOptionIds = selectedItems.map((item) => item.id);

  // 若助手仅下发选项卡片而正文为空，补齐一段可读摘要保证历史上下文完整
  if (!target.content.trim() && target.uiOptions) {
    target.content = target.uiOptions.prompt;
  }

  const executeItem = selectedItems.find((item) => item.actionType === "execute");
  if (executeItem) {
    if (executeItem.payload === "reset_chat") {
      clearConversation();
      return;
    }
    noticeText.value = `已执行快捷操作：${executeItem.label}`;
    return;
  }

  const combinedReply = selectedItems.map((item) => item.payload).join("；");
  void sendUserMessage(combinedReply);
}

function clearConversation(): void {
  activeAbortController?.abort();
  messages.value = [];
  isStreaming.value = false;
  noticeText.value = "";
}
</script>

<template>
  <div class="mx-auto flex h-full max-w-4xl flex-col px-4 py-4">
    <!-- 顶部状态栏 -->
    <header class="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
      <div>
        <h1 class="text-base font-semibold text-slate-900">
          AI FAQ 智能助手
        </h1>
        <p class="text-xs text-slate-500">
          DeepSeek Tool Calling + Qdrant 本地向量检索 + 动态交互选项
        </p>
      </div>

      <div class="flex items-center gap-2 text-xs">
        <span
          v-if="health"
          class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1"
          :class="
            health.qdrant === 'ok' && health.hasDeepSeekKey
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-amber-50 text-amber-700'
          "
        >
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="
              health.qdrant === 'ok' && health.hasDeepSeekKey
                ? 'bg-emerald-500'
                : 'bg-amber-500'
            "
          />
          <template v-if="health.qdrant !== 'ok'">Qdrant 未连接</template>
          <template v-else-if="!health.hasDeepSeekKey">未配置 DEEPSEEK_API_KEY</template>
          <template v-else-if="!health.embeddingReady">Embedding 预热中</template>
          <template v-else>服务就绪 ({{ health.model }})</template>
        </span>
        <span
          v-else
          class="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-rose-700"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-rose-500" />
          后端未连接
        </span>

        <button
          v-if="messages.length > 0"
          type="button"
          class="cursor-pointer rounded-lg border border-slate-200 px-2.5 py-1 text-slate-600 transition hover:bg-slate-100"
          @click="clearConversation"
        >
          清空对话
        </button>
      </div>
    </header>

    <!-- 对话消息列表 -->
    <main
      ref="listContainerRef"
      class="flex-1 space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-100/60 p-4"
    >
      <div
        v-if="messages.length === 0"
        class="flex h-full flex-col items-center justify-center py-10 text-center"
      >
        <div class="max-w-lg space-y-4">
          <h2 class="text-lg font-semibold text-slate-800">
            请问有什么可以帮您？
          </h2>
          <p class="text-sm text-slate-500">
            你可以直接提问平台规则，或体验以下 3 类典型交互场景：
          </p>
          <div class="grid gap-2.5 text-left">
            <button
              v-for="sample in SAMPLE_PROMPTS"
              :key="sample.text"
              type="button"
              :disabled="isStreaming"
              class="cursor-pointer rounded-xl border border-slate-200 bg-white px-4 py-3 transition hover:border-blue-400 hover:bg-blue-50/40"
              @click="sendUserMessage(sample.text)"
            >
              <span class="mb-1 inline-block rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {{ sample.tag }}
              </span>
              <p class="text-sm text-slate-800">{{ sample.text }}</p>
            </button>
          </div>
        </div>
      </div>

      <MessageItem
        v-for="msg in messages"
        :key="msg.id"
        :message="msg"
        @select-options="handleSelectOptions"
      />
    </main>

    <!-- 快捷执行提示 -->
    <p
      v-if="noticeText"
      class="mt-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs text-blue-700"
    >
      {{ noticeText }}
    </p>

    <!-- 底部输入区 -->
    <form
      ref="formRef"
      class="mt-3 flex items-end gap-2.5 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xs"
      @submit.prevent="handleSubmit"
    >
      <label for="chat-input" class="sr-only">输入您的问题</label>
      <textarea
        id="chat-input"
        v-model="inputText"
        placeholder="输入问题，Enter 发送 / Shift+Enter 换行..."
        :disabled="isStreaming"
        class="chat-textarea resize-none rounded-xl bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-60"
        @keydown="handleTextareaKeydown"
      />
      <button
        type="submit"
        :disabled="isStreaming || !inputText.trim()"
        class="shrink-0 cursor-pointer rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
      >
        {{ isStreaming ? "生成中..." : "发送" }}
      </button>
    </form>
  </div>
</template>
