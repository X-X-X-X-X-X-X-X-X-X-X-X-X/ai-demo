import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { z } from "zod";

export const presentOptionsArgsSchema = z.object({
  prompt: z.string().min(1, "选项引导语不能为空"),
  selectionMode: z.enum(["single", "multiple"]),
  options: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        description: z.string().optional(),
        actionType: z.enum(["reply", "execute"]),
        payload: z.string().min(1),
      })
    )
    .min(1, "至少需要提供一个可选项")
    .max(8, "单次最多展示 8 个可选项"),
});

export type PresentOptionsArgs = z.infer<typeof presentOptionsArgsSchema>;

export const presentOptionsToolDefinition: ChatCompletionTool = {
  type: "function",
  function: {
    name: "present_options",
    description:
      "当检索结果存在多种分支方案、需要用户选择具体场景或确认下一步操作时，向前端下发可点击的单选/多选卡片。调用此工具后本轮对话会暂停等待用户点击。",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "展示在选项卡片上方的引导语，简明说明需要用户选择什么",
        },
        selectionMode: {
          type: "string",
          enum: ["single", "multiple"],
          description: "single 表示单选（点击即提交），multiple 表示多选（勾选后确认）",
        },
        options: {
          type: "array",
          description: "可点击选项列表，通常 2 到 6 项",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "选项唯一英文/数字标识，如 opt_unshipped" },
              label: { type: "string", description: "选项卡片标题，简短明确" },
              description: { type: "string", description: "可选补充说明" },
              actionType: {
                type: "string",
                enum: ["reply", "execute"],
                description:
                  "reply 表示点击后作为用户的选择文本发回对话继续解答；execute 表示触发前端快捷动作（目前支持 payload='reset_chat' 重置会话）",
              },
              payload: {
                type: "string",
                description:
                  "actionType 为 reply 时填点击后回传的自然语言选择（如：'我选择：未发货订单全额取消'）；为 execute 时填指令名",
              },
            },
            required: ["id", "label", "actionType", "payload"],
            additionalProperties: false,
          },
        },
      },
      required: ["prompt", "selectionMode", "options"],
      additionalProperties: false,
    },
  },
};
