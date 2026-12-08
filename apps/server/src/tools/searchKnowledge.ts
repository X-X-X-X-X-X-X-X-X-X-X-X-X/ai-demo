import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { z } from "zod";
import { searchFaq } from "../vector/qdrant.js";

export const searchKnowledgeArgsSchema = z.object({
  query: z.string().min(1, "检索关键词不能为空"),
  topK: z.number().int().min(1).max(8).optional().default(4),
  category: z.string().min(1).optional(),
});

export type SearchKnowledgeArgs = z.infer<typeof searchKnowledgeArgsSchema>;

export const searchKnowledgeToolDefinition: ChatCompletionTool = {
  type: "function",
  function: {
    name: "search_knowledge_base",
    description:
      "从自有 FAQ 知识库中检索业务规则、售后退款、发票、物流、套餐计费、账号安全与技术支持等问题。任何涉及平台业务规则的提问必须先调用此工具获取依据。",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "提炼后的中文检索关键词或完整问题语义",
        },
        topK: {
          type: "integer",
          description: "返回最相关的条目数量，默认 4，最大 8",
          minimum: 1,
          maximum: 8,
        },
        category: {
          type: "string",
          description:
            "可选分类过滤，如：客服与服务时间、发票与报销、物流与配送、账号安全、售后退款、套餐与计费、技术支持",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
};

export async function executeSearchKnowledge(args: SearchKnowledgeArgs) {
  const items = await searchFaq({
    query: args.query,
    topK: args.topK,
    category: args.category,
  });

  if (items.length === 0) {
    return {
      hit: false,
      items: [],
      message: "知识库未命中高相关内容，请如实告知用户当前知识库暂无该信息，严禁编造规则。",
    };
  }

  return {
    hit: true,
    items,
  };
}
