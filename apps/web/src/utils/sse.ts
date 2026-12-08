import type {
  ChatRequestMessage,
  ToolStatusEvent,
  UiOptionsPayload,
} from "../types/chat";

export interface StreamChatCallbacks {
  onToolStatus: (payload: ToolStatusEvent) => void;
  onTextDelta: (delta: string) => void;
  onUiOptions: (payload: UiOptionsPayload) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

function dispatchSseBlock(rawBlock: string, callbacks: StreamChatCallbacks): void {
  const trimmed = rawBlock.trim();
  if (!trimmed) return;

  let eventName = "message";
  const dataLines: string[] = [];

  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length === 0) return;
  const rawData = dataLines.join("\n");

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawData) as Record<string, unknown>;
  } catch {
    console.warn("[SSE] 无法解析事件 JSON:", rawData);
    return;
  }

  console.debug("[SSE]", eventName, parsed);

  switch (eventName) {
    case "tool_status":
      callbacks.onToolStatus(parsed as unknown as ToolStatusEvent);
      break;
    case "text_delta":
      if (typeof parsed.delta === "string") {
        callbacks.onTextDelta(parsed.delta);
      }
      break;
    case "ui_options":
      callbacks.onUiOptions(parsed as unknown as UiOptionsPayload);
      break;
    case "done":
      callbacks.onDone();
      break;
    case "error":
      callbacks.onError(
        typeof parsed.message === "string" ? parsed.message : "请求处理失败"
      );
      break;
    default:
      break;
  }
}

/**
 * 核心位置：基于原生 fetch + ReadableStream 解析 POST SSE 流。
 *
 * 隐患提示：
 * - 网络传输的 chunk 边界不保证与 SSE 事件边界对齐，必须通过 buffer 保留半截事件块，仅消费 `\r\n\r\n` 或 `\n\n` 之前的完整块；
 * - 流结束时需 flush decoder 并处理 buffer 中可能残余的最后一条事件。
 */
export async function streamChat(
  messages: ChatRequestMessage[],
  callbacks: StreamChatCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
    signal,
  });

  if (!response.ok || !response.body) {
    let errorMsg = `请求失败 (HTTP ${response.status})`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson.error) errorMsg = errJson.error;
    } catch {
      // 忽略非 JSON 错误体
    }
    callbacks.onError(errorMsg);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let doneReceived = false;

  const wrappedCallbacks: StreamChatCallbacks = {
    ...callbacks,
    onDone: () => {
      doneReceived = true;
      callbacks.onDone();
    },
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    // 最后一个元素可能是不完整的半截事件块，留待下一次 chunk 拼接
    buffer = parts.pop() ?? "";

    for (const part of parts) {
      dispatchSseBlock(part, wrappedCallbacks);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    dispatchSseBlock(buffer, wrappedCallbacks);
  }

  if (!doneReceived) {
    callbacks.onDone();
  }
}
