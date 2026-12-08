import type {
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
} from "openai/resources/chat/completions";
import { config } from "../config.js";
import { presentOptionsArgsSchema } from "../tools/presentOptions.js";
import { AGENT_TOOLS } from "../tools/registry.js";
import {
  executeSearchKnowledge,
  searchKnowledgeArgsSchema,
} from "../tools/searchKnowledge.js";
import { getDeepSeekClient } from "./client.js";
import { SYSTEM_PROMPT } from "./prompt.js";

export interface ClientChatMessage {
  role: "user" | "assistant";
  content: string;
}

export type SseEventName =
  | "tool_status"
  | "text_delta"
  | "ui_options"
  | "done"
  | "error";

export type SendSseEvent = (event: SseEventName, data: unknown) => Promise<void>;

interface StreamToolAccumulator {
  id: string;
  name: string;
  arguments: string;
}

const MAX_TOOL_STEPS = 5;

/**
 * 核心位置：后端 Agent 多步工具调度循环。
 *
 * 调度逻辑：
 * 1. 每轮携带完整会话历史与工具定义向 DeepSeek 发起流式请求；
 * 2. 文本 token 实时通过 `text_delta` 推向前端，工具调用参数按 `index` 分片拼接；
 * 3. 若模型决定调用 `search_knowledge_base`，执行本地向量化 + Qdrant 检索后，将 `assistant(tool_calls)` 与 `tool(result)` 成对写入历史继续推理；
 * 4. 若模型决定调用 `present_options`，通过 Zod 校验后下发 `ui_options` 并立即终止循环，交还控制权给用户操作。
 *
 * 隐患提示：
 * - 流式模式下 `tool_calls` 参数分片到达，严禁在流未结束前 `JSON.parse`；
 * - 会话历史中的 `assistant(tool_calls)` 与 `tool(tool_call_id)` 必须严格成对闭合，否则下一轮请求 DeepSeek 接口会返回 400 错误。
 */
export async function runAgentLoop(params: {
  clientMessages: ClientChatMessage[];
  sendEvent: SendSseEvent;
  signal?: AbortSignal;
}): Promise<void> {
  const { clientMessages, sendEvent, signal } = params;
  const openai = getDeepSeekClient();

  const workingMessages: ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...clientMessages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    })),
  ];

  let totalUsage: unknown = undefined;

  for (let step = 1; step <= MAX_TOOL_STEPS; step++) {
    if (signal?.aborted) {
      return;
    }

    const stream = await openai.chat.completions.create(
      {
        model: config.deepseekModel,
        messages: workingMessages,
        tools: AGENT_TOOLS,
        stream: true,
        stream_options: { include_usage: true },
        temperature: 0.3,
      },
      { signal }
    );

    let textContent = "";
    const toolMap = new Map<number, StreamToolAccumulator>();

    for await (const chunk of stream) {
      if (signal?.aborted) {
        return;
      }

      if (chunk.usage) {
        totalUsage = chunk.usage;
      }

      const choice = chunk.choices[0];
      if (!choice) continue;

      const delta = choice.delta;
      if (delta.content) {
        textContent += delta.content;
        await sendEvent("text_delta", { delta: delta.content });
      }

      if (delta.tool_calls) {
        for (const tcChunk of delta.tool_calls) {
          const current = toolMap.get(tcChunk.index) ?? {
            id: "",
            name: "",
            arguments: "",
          };
          if (tcChunk.id) current.id = tcChunk.id;
          if (tcChunk.function?.name) current.name += tcChunk.function.name;
          if (tcChunk.function?.arguments) {
            current.arguments += tcChunk.function.arguments;
          }
          toolMap.set(tcChunk.index, current);
        }
      }
    }

    const toolCalls: ChatCompletionMessageToolCall[] = Array.from(toolMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([, item], idx) => ({
        id: item.id || `call_${step}_${idx}`,
        type: "function",
        function: {
          name: item.name,
          arguments: item.arguments || "{}",
        },
      }));

    // 本轮无工具调用，说明模型已输出完整纯文字回答
    if (toolCalls.length === 0) {
      break;
    }

    // 先将包含 tool_calls 的 assistant 消息写入历史，保证与后续 tool 响应成对
    workingMessages.push({
      role: "assistant",
      content: textContent || null,
      tool_calls: toolCalls,
    });

    let shouldStopForUserAction = false;

    for (const tc of toolCalls) {
      let rawArgs: unknown;
      try {
        rawArgs = JSON.parse(tc.function.arguments);
      } catch {
        console.error(`[Agent] 工具 ${tc.function.name} 参数 JSON 解析失败:`, tc.function.arguments);
        await sendEvent("error", {
          code: "TOOL_ARGS_PARSE_ERROR",
          message: `工具 ${tc.function.name} 参数格式异常，无法解析`,
        });
        return;
      }

      if (tc.function.name === "search_knowledge_base") {
        const parsed = searchKnowledgeArgsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          await sendEvent("error", {
            code: "TOOL_VALIDATION_ERROR",
            message: "知识库检索参数校验失败",
          });
          return;
        }

        await sendEvent("tool_status", {
          tool: "search_knowledge_base",
          status: "running",
          message: `正在检索 FAQ 知识库：${parsed.data.query}`,
        });

        const result = await executeSearchKnowledge(parsed.data);

        await sendEvent("tool_status", {
          tool: "search_knowledge_base",
          status: "done",
          message: result.hit
            ? `已命中 ${result.items.length} 条相关 FAQ`
            : "未命中高相关 FAQ 内容",
        });

        workingMessages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        });
      } else if (tc.function.name === "present_options") {
        const parsed = presentOptionsArgsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          console.error("[Agent] present_options 参数校验失败:", parsed.error.flatten());
          await sendEvent("error", {
            code: "TOOL_VALIDATION_ERROR",
            message: "交互选项参数校验失败",
          });
          return;
        }

        await sendEvent("ui_options", parsed.data);
        workingMessages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify({ status: "options_displayed" }),
        });
        shouldStopForUserAction = true;
      } else {
        workingMessages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify({ error: `未知工具: ${tc.function.name}` }),
        });
      }
    }

    if (shouldStopForUserAction) {
      break;
    }

    if (step === MAX_TOOL_STEPS) {
      await sendEvent("text_delta", {
        delta: "\n\n（已达到单轮最大工具调用步数，如需进一步排查请细化您的描述。）",
      });
    }
  }

  await sendEvent("done", { usage: totalUsage ?? null });
}
