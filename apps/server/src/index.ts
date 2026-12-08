import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { config } from "./config.js";
import { runAgentLoop } from "./llm/agent.js";
import { isEmbeddingReady, warmupEmbedding } from "./vector/embedding.js";
import { checkQdrantHealth } from "./vector/qdrant.js";

const app = new Hono();

app.use(
  "/api/*",
  cors({
    origin: ["http://localhost:5173", "http://127.0.0.1:5173"],
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type"],
  })
);

const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1),
      })
    )
    .min(1, "消息列表不能为空"),
});

app.get("/api/health", async (c) => {
  const qdrantOk = await checkQdrantHealth();
  return c.json({
    status: "ok",
    qdrant: qdrantOk ? "ok" : "error",
    embeddingReady: isEmbeddingReady(),
    hasDeepSeekKey: config.hasDeepSeekKey,
    model: config.deepseekModel,
  });
});

app.post("/api/chat", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "请求体必须是合法 JSON" }, 400);
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "请求参数不合法", details: parsed.error.flatten() }, 400);
  }

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    stream.onAbort(() => {
      abortController.abort();
    });

    const sendEvent = async (event: string, data: unknown) => {
      await stream.writeSSE({
        event,
        data: JSON.stringify(data),
      });
    };

    try {
      await runAgentLoop({
        clientMessages: parsed.data.messages,
        sendEvent,
        signal: abortController.signal,
      });
    } catch (error) {
      if (abortController.signal.aborted) {
        return;
      }
      const message = error instanceof Error ? error.message : "服务内部错误";
      console.error("[Server] /api/chat 处理异常:", error);
      await sendEvent("error", {
        code: "AGENT_EXECUTION_ERROR",
        message,
      });
    }
  });
});

serve(
  {
    fetch: app.fetch,
    port: config.port,
  },
  (info) => {
    console.info(`[Server] Hono 服务已启动: http://localhost:${info.port}`);
    if (!config.hasDeepSeekKey) {
      console.warn(
        "[Server] 警告：尚未配置有效的 DEEPSEEK_API_KEY，请在根目录 .env 中补充后再发起对话"
      );
    }
    // 异步预热本地 Embedding 模型，不阻塞端口监听
    warmupEmbedding().catch((err) => {
      console.error("[Server] 本地 Embedding 模型预热失败:", err);
    });
  }
);
