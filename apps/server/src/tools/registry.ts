import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { presentOptionsToolDefinition } from "./presentOptions.js";
import { searchKnowledgeToolDefinition } from "./searchKnowledge.js";

export const AGENT_TOOLS: ChatCompletionTool[] = [
  searchKnowledgeToolDefinition,
  presentOptionsToolDefinition,
];
