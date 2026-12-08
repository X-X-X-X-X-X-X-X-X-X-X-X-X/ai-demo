export interface ToolStatusEvent {
  tool: string;
  status: "running" | "done";
  message: string;
}

export interface UiOptionItem {
  id: string;
  label: string;
  description?: string;
  actionType: "reply" | "execute";
  payload: string;
}

export interface UiOptionsPayload {
  prompt: string;
  selectionMode: "single" | "multiple";
  options: UiOptionItem[];
}

export interface ChatRequestMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolStatuses: ToolStatusEvent[];
  uiOptions: UiOptionsPayload | null;
  selectedOptionIds: string[];
  optionsLocked: boolean;
  isStreaming: boolean;
  errorMessage?: string;
}

export interface HealthStatus {
  status: string;
  qdrant: "ok" | "error";
  embeddingReady: boolean;
  hasDeepSeekKey: boolean;
  model: string;
}
