# AI 工具调用与知识库交互式对话 Demo — 技术选型与实施方案

## 一、项目目标与核心能力

本项目旨在构建一个轻量、链路透明、贴近生产 RAG 架构的 AI 对话 Demo，基于 **Vue 3 + Hono + DeepSeek + Qdrant + 本地中文 Embedding**，围绕 **FAQ 自有知识库** 完整跑通以下 4 项核心能力闭环：

1. **多轮流式对话**：用户输入自然语言消息，Vue 3 前端通过 SSE 实时流式接收并渲染 AI 回复与工具执行状态。
2. **意图识别与 Tool Calling**：DeepSeek 模型根据用户意图自主决定直接回复或调用后端工具，不依赖重型黑盒编排框架。
3. **自有 FAQ 知识库向量检索**：后端工具利用本地 `@huggingface/transformers`（`Xenova/bge-small-zh-v1.5`）向量化查询语句，在独立部署的 Qdrant 向量库中执行语义检索与相关度阈值过滤，为模型提供可信上下文。
4. **双模态响应（文字回答 / 选项交互）**：根据检索结果与问题复杂度，AI 可直接流式输出文字答案，或通过专用交互工具向前端下发可点击的单选/多选选项卡片，由用户点击后回传并触发后续操作。

---

## 二、技术选型方案

本项目已锁定全部技术栈（轻量前后端分离 + Tool-Driven UI + Qdrant 独立向量库 + DeepSeek API + 本地 Embedding），具体选型如下：

| 层级 | 最终选型 | 核心用途与选型理由 |
| :--- | :--- | :--- |
| **仓库与包管理** | `pnpm` Workspace（Monorepo） | 单仓管理 `apps/web` 与 `apps/server`，共享类型定义直观，依赖安装速度快。 |
| **前端框架** | Vite + TypeScript + **Vue 3** | 组合式 API（`<script setup>`）开发体验流畅，构建迅速、类型完备。 |
| **前端样式与渲染** | Tailwind CSS + `markdown-it` + 原生 `fetch`（`ReadableStream`） | 快速搭建对话界面与选项卡片；原生 `fetch` 流式读取 `POST` 请求的 SSE 响应，避免 `EventSource` 仅支持 `GET` 的限制。 |
| **后端服务** | Node.js + TypeScript + **Hono** | 极简轻量，原生基于 Web Standard `ReadableStream`，编写 SSE 流式响应干净直接；无重框架黑盒，完全掌控 Agent 循环。 |
| **模型接入与校验** | 官方 `openai` SDK + `zod` | 接入 DeepSeek 兼容协议接口（`deepseek-chat`）；`zod` 用于强校验模型输出的工具 JSON 参数。 |
| **对话大模型** | **DeepSeek API**（`deepseek-chat`） | 具备稳定的中文理解与 Function Calling 能力，仅需单个 `DEEPSEEK_API_KEY`；因 DeepSeek 官方不提供 Embeddings 接口，向量化能力与对话模型解耦。 |
| **本地 Embedding** | **`@huggingface/transformers`** + **`Xenova/bge-small-zh-v1.5`** | Node.js 本地 CPU 离线推理，输出 **512 维**中文语义向量（`pooling: "cls"`，`normalize: true`），零额外 API 费用；支持通过 `HF_ENDPOINT` 镜像加速首次模型下载。 |
| **独立向量库** | **Qdrant**（Docker 单容器） | 官方 `@qdrant/js-client-rest` 对 Node.js/TS 支持极佳，Collection 配置 `size: 512, distance: "Cosine"`；自带 Web Dashboard（`http://localhost:6333/dashboard`）便于直观查看 FAQ 切片与 Payload。 |
| **知识库源文档** | **FAQ**（`knowledge/faq.md`） | 按问答条目切片并提取分类元数据入库，贴近客服问答与多分支业务引导场景。 |

---

## 三、核心流程与架构设计

### 1. 整体系统架构与双链路图

系统由**离线 FAQ 知识入库**与**在线对话调度**两条独立链路组成，均围绕本地 `bge-small-zh-v1.5` 向量模型与 Qdrant 向量库协同工作：

```mermaid
flowchart TD
    subgraph Offline["离线链路：FAQ 知识库入库"]
        D["FAQ 知识文档 (knowledge/faq.md)"] --> C["问答切片与元数据提取 (Chunking)"]
        C --> E["本地 Embedding (@huggingface/transformers / bge-small-zh-v1.5)"]
        E --> Q[("Qdrant 向量库 (512维 Cosine)")]
    end

    subgraph Online["在线链路：对话与工具调度"]
        U["用户输入 / 点击选项回传"] --> FE["Vue 3 前端 UI (SSE 解析与选项渲染)"]
        FE -->|"POST /api/chat (SSE)"| API["Hono 后端服务"]
        API --> Loop["Agent Loop (多步推理循环)"]
        Loop <-->|"Chat Completions Stream + Tools"| LLM["DeepSeek API (deepseek-chat)"]

        Loop -->|"意图判定：查 FAQ 知识库"| T1["工具: search_knowledge_base"]
        T1 -->|"本地生成 512 维 Query 向量"| LocalEmb["本地 Embedding (bge-small-zh-v1.5)"]
        LocalEmb -->|"Cosine 相似度检索"| Q
        Q -->|"返回 Top-K FAQ 切片 + 分数"| T1
        T1 -->|"封装 Tool Result 回灌消息历史"| Loop

        Loop -->|"意图判定：需用户决策/选择"| T2["工具: present_options"]
        T2 -->|"Zod 参数校验"| Loop

        Loop -->|"text_delta (纯文字)"| FE
        Loop -->|"ui_options (交互选项卡片)"| FE
    end
```

### 2. 单轮对话与选项回传交互时序图

以下时序图展示完整的一轮交互：从用户提问、本地向量化与 Qdrant 检索、双分支响应（直接文字 vs 下发选项），到用户点击选项触发下一轮操作：

```mermaid
sequenceDiagram
    actor User as 用户
    participant Web as Vue 3 前端
    participant Server as Hono 后端 (Agent Loop)
    participant Emb as 本地 Embedding (bge-small-zh-v1.5)
    participant Qdrant as Qdrant 向量库
    participant DeepSeek as DeepSeek API

    User->>Web: 输入问题并发送
    Web->>Server: POST /api/chat (messages)
    Server->>DeepSeek: 流式请求 (携带 tools 定义)
    DeepSeek-->>Server: 返回 tool_calls: search_knowledge_base(query)
    Server-->>Web: SSE: tool_status (正在检索知识库...)

    Server->>Emb: 调用 embedQuery(query) 生成 512 维向量 (含 BGE 查询前缀)
    Emb-->>Server: 返回归一化向量
    Server->>Qdrant: 向量相似检索 (Top-K + scoreThreshold)
    Qdrant-->>Server: 返回命中 FAQ 切片 (或空结果)
    Server->>DeepSeek: 追加 assistant(tool_calls) 与 tool(result) 再次请求

    alt 分支 A：答案明确，直接文字回复
        DeepSeek-->>Server: 流式返回文本 token
        Server-->>Web: SSE: text_delta (逐字推送)
        Server-->>Web: SSE: done
        Web-->>User: 展示完整 Markdown 文字答案
    else 分支 B：存在多分支/需确认，调用选项工具
        DeepSeek-->>Server: 返回 tool_calls: present_options(...)
        Server->>Server: Zod 校验选项结构，生成交互载荷
        Server-->>Web: SSE: ui_options (prompt + options[])
        Server-->>Web: SSE: done (本轮交还控制权给用户)
        Web-->>User: 渲染可点击选项按钮/卡片

        User->>Web: 点击某个选项 (锁定卡片防止重复点击)
        Web->>Server: POST /api/chat (携带所选选项 payload 作为新消息)
        Server->>DeepSeek: 基于历史上下文继续推理或执行后续答复
        DeepSeek-->>Server: 流式返回最终文字回复
        Server-->>Web: SSE: text_delta + done
        Web-->>User: 展示选择后的处理结果
    end
```

---

## 四、核心接口与协议设计

### 1. 工具定义（仅保留 2 个核心工具）

通过精简工具集降低模型幻觉率与意图误判概率：

#### 工具 1：`search_knowledge_base`
- **用途**：当用户询问业务规则、常见问题（FAQ）、操作指引或需要事实依据时，从自有 FAQ 知识库中检索相关切片。
- **入参 Schema（Zod 校验）**：
  ```ts
  {
    query: string;       // 提炼后的检索关键词或语义问句
    topK?: number;       // 返回条数，默认 4，最大 8
    category?: string;   // 可选分类过滤（匹配 Qdrant payload.category）
  }
  ```
- **服务端执行逻辑**：
  1. 调用本地 `embedQuery(query)`，拼接 BGE 查询前缀后经 `Xenova/bge-small-zh-v1.5` 生成 512 维归一化向量。
  2. 请求 Qdrant `search` 接口，设置 `score_threshold`（如 `0.45`，具体随 FAQ 实测分值微调）与可选 `filter.category`。
  3. **防幻觉兜底**：若无结果或全部低于阈值，明确返回 `{ hit: false, items: [], message: "知识库未命中高相关内容" }`，并在 System Prompt 中约束 DeepSeek 不得编造未检索到的规则。

#### 工具 2：`present_options`
- **用途**：当 FAQ 检索结果包含多种处理方案、需要用户确认下一步动作、或需要引导用户补充前提条件时，向前端渲染结构化可点击选项。
- **入参 Schema（Zod 校验）**：
  ```ts
  {
    prompt: string; // 展示在选项卡片上方的引导语
    selectionMode: "single" | "multiple";
    options: Array<{
      id: string;                 // 选项唯一标识
      label: string;              // 按钮/卡片主标题
      description?: string;       // 可选补充说明
      actionType: "reply" | "execute"; // reply: 作为用户选择回传对话; execute: 触发前端/后端指定动作
      payload: string;            // 点击后回传给下一轮对话的语义文本或指令载荷
    }>;
  }
  ```
- **服务端执行逻辑**：
  1. 使用 Zod 校验 `present_options` 参数完整性。
  2. 向前端 SSE 推送 `ui_options` 事件。
  3. 同步向消息历史补齐合法的 `tool` 响应（如 `{ status: "presented_to_user" }`）以便后续多轮对话上下文闭合，随后**立即终止当前 Agent Loop**，交还控制权给用户操作。

---

### 2. 前后端 SSE 事件协议（`POST /api/chat`）

响应头设置 `Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-cache`。每条事件格式如下：

```text
event: <事件名>
data: <JSON 字符串>
```

| 事件名 | Payload 示例 | 前端处理逻辑 |
| :--- | :--- | :--- |
| `tool_status` | `{"tool":"search_knowledge_base","status":"running","message":"正在检索知识库..."}` | 在当前 AI 消息气泡顶部展示状态提示条，完成后折叠或更新为完成态。 |
| `text_delta` | `{"delta":"根据售后 FAQ 规则，"}` | 增量追加到当前 AI 回复文本，并实时渲染 Markdown。 |
| `ui_options` | `{"prompt":"请选择您要咨询的具体场景：","selectionMode":"single","options":[{"id":"opt_1","label":"未发货申请全额退款","description":"下单后未出库订单可直接取消","actionType":"reply","payload":"我选择：未发货申请全额退款（opt_1）"}]}` | 在当前 AI 消息末尾挂载 `OptionCard.vue` 交互卡片组件；用户点击提交后将其置为已选锁定态。 |
| `done` | `{"usage":{"total_tokens":420}}` | 结束本轮流式接收，恢复输入框可发送状态。 |
| `error` | `{"code":"TOOL_VALIDATION_ERROR","message":"选项参数解析失败"}` | 展示友好的错误提示并停止加载动画。 |

---

### 3. 后端 Agent Loop 核心逻辑说明

后端不依赖第三方 Agent 框架，直接编写透明可控的循环调度器：

```ts
// 核心位置：Agent 多步工具调度循环
let step = 0;
const MAX_TOOL_STEPS = 5;

while (step < MAX_TOOL_STEPS) {
  step++;
  // 1. 发起 DeepSeek 流式请求（传入当前 messages 与 [search_knowledge_base, present_options]）
  const stream = await openai.chat.completions.create({
    model: env.DEEPSEEK_MODEL,
    messages,
    tools,
    stream: true,
  });

  // 2. 边读取流边区分两类输出：
  //    - delta.content -> 实时通过 SSE 推送 text_delta
  //    - delta.tool_calls -> 按 chunk.index 缓存拼接 id、name 与 arguments 字符串
  const { textContent, toolCalls } = await consumeStreamAndPushText(stream, sseWriter);

  // 3. 若本轮无工具调用，说明模型已完成纯文字回答，跳出循环
  if (toolCalls.length === 0) {
    break;
  }

  // 4. 先将本轮 assistant 消息（含完整 tool_calls）写入 messages，保证上下文成对
  messages.push({ role: "assistant", content: textContent || null, tool_calls: toolCalls });

  let shouldStopForUserAction = false;

  // 5. 逐个解析与执行工具
  for (const tc of toolCalls) {
    const parsedArgs = JSON.parse(tc.function.arguments); // 需 try-catch 兜底并校验

    if (tc.function.name === "search_knowledge_base") {
      sseWriter.send("tool_status", { tool: "search_knowledge_base", status: "running", message: "正在检索知识库..." });
      const result = await runSearchKnowledgeBase(parsedArgs);
      sseWriter.send("tool_status", { tool: "search_knowledge_base", status: "done", message: `命中 ${result.items.length} 条相关知识` });
      messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result) });
    } else if (tc.function.name === "present_options") {
      const validated = presentOptionsSchema.parse(parsedArgs);
      sseWriter.send("ui_options", validated);
      messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify({ status: "options_displayed" }) });
      shouldStopForUserAction = true;
    }
  }

  // 6. 若已向用户下发交互选项，立即结束循环，等待用户点击选项触发下一轮 /api/chat
  if (shouldStopForUserAction) {
    break;
  }
}
```

---

### 4. 关键实现注意点与潜在隐患

1. **流式 Tool Calls 参数分片拼接**：DeepSeek 在 `stream: true` 时，`tool_calls[i].function.arguments` 是逐段下发的 JSON 字符串片段，必须按 `index` 累加完整、流结束后再统一 `JSON.parse` 与 `zod` 校验，切忌在流中途解析。
2. **本地 Embedding 模型单例复用与首次下载加速**：`@huggingface/transformers` 加载 ONNX 模型耗时和内存占用较高，**必须在服务端做模块级单例缓存与启动预热**，严禁在每次请求时重新实例化 Pipeline（会导致内存溢出与高延迟）；国内网络环境建议在 `.env` 配置 `HF_ENDPOINT=https://hf-mirror.com` 加速首次拉取与本地缓存。
3. **BGE 中文模型维度与查询指令前缀**：`Xenova/bge-small-zh-v1.5` 输出固定 **512 维**向量（`pooling: "cls"`，`normalize: true`），Qdrant Collection 必须固定创建为 `size: 512, distance: "Cosine"`。同时按 BGE 规范：**入库文档切片不加前缀**，而**检索 Query 必须拼接前缀** `"为这个句子生成表示以用于检索相关文章："` 以保障检索召回精度。
4. **消息历史 `tool_calls` 与 `tool` 成对约束**：多轮对话中一旦向 `messages` 写入带有 `tool_calls` 的 `assistant` 消息，就必须紧跟对应 `tool_call_id` 的 `tool` 角色消息；即使用户点击了 `present_options` 卡片，会话历史也应保持完整闭合，否则下次请求 DeepSeek API 会返回 `400 Bad Request`。
5. **选项卡片防重复触发与状态锁定**：用户点击某个选项（或勾选多选确认）后，Vue 前端应立即将该卡片设为已选锁定态（只读展示用户所选项），避免用户多次点击导致并发发起多个 `/api/chat` 请求污染上下文。
6. **检索低分过滤与防幻觉**：若用户问题超出自有 FAQ 范围，不能强行把低相似度切片塞给模型误导输出；需通过 `score_threshold` 过滤并在工具返回中显式标记未命中，由模型如实告知用户或给出引导性选项。

---

## 五、推荐目录结构

```text
ai-demo/
├── README.md
├── package.json                  # pnpm workspace 根配置与联合启动脚本
├── pnpm-workspace.yaml
├── docker-compose.yml            # 一键启动 Qdrant 服务（映射 6333/6334 端口与持久化卷）
├── .env.example                  # DeepSeek API、本地 Embedding 与 Qdrant 配置模板
├── knowledge/                    # 自有 FAQ 知识库原始文档
│   └── faq.md
└── apps/
    ├── server/                   # Hono + TypeScript 后端
    │   ├── package.json
    │   ├── tsconfig.json
    │   └── src/
    │       ├── index.ts          # Hono 入口与 /api/chat 路由（含模型预热）
    │       ├── config.ts         # 环境变量读取与 Zod 校验
    │       ├── llm/
    │       │   ├── client.ts     # DeepSeek OpenAI 兼容客户端
    │       │   ├── prompt.ts     # System Prompt 与工具使用约束
    │       │   └── agent.ts      # Agent Loop 与 SSE 流式调度
    │       ├── tools/
    │       │   ├── registry.ts   # 工具定义导出与 Zod Schema
    │       │   ├── searchKnowledge.ts
    │       │   └── presentOptions.ts
    │       ├── vector/
    │       │   ├── embedding.ts  # @huggingface/transformers 单例与 embedQuery/embedDocument
    │       │   └── qdrant.ts     # Qdrant 客户端封装与 Cosine 检索逻辑
    │       └── scripts/
    │           └── ingest.ts     # 离线 FAQ 文档切片、本地向量化与 Qdrant 入库脚本
    └── web/                      # Vite + Vue 3 + TypeScript 前端
        ├── package.json
        ├── index.html
        └── src/
            ├── App.vue
            ├── types/chat.ts     # SSE 事件与消息/选项类型定义
            ├── utils/sse.ts      # fetch ReadableStream SSE 解析器
            └── components/
                ├── ChatWindow.vue
                ├── MessageItem.vue
                ├── ToolStatusBadge.vue
                └── OptionCard.vue
```

---

## 六、分阶段实施路线

### 阶段 1：基础工程与 Qdrant 环境搭建
- **工作内容**：初始化 `pnpm` Monorepo，配置 `docker-compose.yml` 启动 Qdrant 容器，建立 `.env.example` 与服务端公共配置模块。
- **验收标准**：本地成功启动 Qdrant，可通过浏览器访问 Qdrant Dashboard（`http://localhost:6333/dashboard`），Hono 服务端健康检查接口返回正常。

### 阶段 2：本地 Embedding 与 FAQ 知识库离线入库链路
- **工作内容**：在 `knowledge/faq.md` 编写示例 FAQ 文档，实现 `vector/embedding.ts`（加载 `Xenova/bge-small-zh-v1.5` 单例并区分 `embedDocument` 与带前缀的 `embedQuery`），编写 `ingest.ts` 完成 FAQ 按条切片并写入 Qdrant `faq_knowledge` Collection（`size: 512, distance: "Cosine"`）。
- **验收标准**：运行入库脚本后，在 Qdrant Dashboard 中可查看到对应 Collection 的 512 维向量点数与原始 FAQ Payload；使用测试 query 可检索出正确的 Top-K 切片。

### 阶段 3：后端 Agent Loop 与双工具实现
- **工作内容**：实现 `/api/chat` 流式 SSE 接口、`agent.ts` 多步调度循环（接入 `deepseek-chat`）、`search_knowledge_base` 工具（含本地向量化、阈值过滤与空结果兜底）及 `present_options` 工具（含 Zod 校验与下发后中断循环）。
- **验收标准**：请求 `/api/chat` 能清晰观察到 `tool_status`、`text_delta`、`ui_options`、`done` 四类标准 SSE 事件流，且多轮上下文消息结构完整。

### 阶段 4：Vue 3 对话界面与动态选项交互
- **工作内容**：搭建 Vue 3 聊天窗口、`markdown-it` 文本流式渲染、工具调用状态条，以及支持单选/多选的 `OptionCard.vue` 组件；实现点击选项后锁定原卡片并将选项 `payload` 作为新一轮用户输入发回 `/api/chat`。
- **验收标准**：前端界面可完整发送消息、实时逐字渲染文字答案、展示选项卡片并在点击后自然衔接下一轮 AI 响应，无重复点击或消息乱序问题。

### 阶段 5：Prompt 调优与典型场景端到端联调
- **工作内容**：针对性打磨 System Prompt（明确何时直接文字回答、何时查 FAQ、何时调用 `present_options`），重点联调 3 类典型场景并验证端到端表现：
  1. **直接文字回答**：日常寒暄或无需查库/选型的明确问答，直接流式输出文字；
  2. **查库后直接回答**：命中明确唯一 FAQ 答案的问题，先检索知识库再流式给出基于事实的解答；
  3. **查库后给出选项引导**：问题存在多分支条件或需用户选择操作时，先检索 FAQ 再弹出选项卡片，用户点击后继续完成闭环操作。
- **验收标准**：三类场景意图触发准确，未命中 FAQ 时不胡编乱造，整体交互流畅。

---

## 七、最终确认配置与环境变量参考

### 已锁定选型汇总
- **前端**：Vue 3 + Vite + TypeScript + Tailwind CSS + `markdown-it`
- **后端**：Hono + TypeScript + `openai` SDK + `zod`
- **对话模型**：DeepSeek（`deepseek-chat`）
- **本地 Embedding**：`@huggingface/transformers` + `Xenova/bge-small-zh-v1.5`（512 维）
- **向量数据库**：Qdrant（Docker 部署，`@qdrant/js-client-rest`）
- **知识库主题**：FAQ（`knowledge/faq.md`）

### `.env.example` 参考模板

```env
# 服务端端口
PORT=3001

# DeepSeek 对话 API 配置
DEEPSEEK_API_KEY=your_deepseek_api_key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat

# 本地 Embedding 模型配置（@huggingface/transformers）
EMBEDDING_MODEL=Xenova/bge-small-zh-v1.5
# 国内网络建议保留镜像地址以加速首次模型下载
HF_ENDPOINT=https://hf-mirror.com

# Qdrant 向量数据库配置
QDRANT_URL=http://localhost:6333
QDRANT_COLLECTION=faq_knowledge
```
