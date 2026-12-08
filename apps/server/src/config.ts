import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
// 无论从仓库根目录还是 apps/server 目录启动，均统一读取仓库根目录下的 .env
export const REPO_ROOT = path.resolve(currentDir, "../../..");
dotenv.config({ path: path.join(REPO_ROOT, ".env") });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  DEEPSEEK_API_KEY: z.string().optional().default(""),
  DEEPSEEK_BASE_URL: z.string().url().default("https://api.deepseek.com"),
  DEEPSEEK_MODEL: z.string().min(1).default("deepseek-chat"),
  EMBEDDING_MODEL: z.string().min(1).default("Xenova/bge-small-zh-v1.5"),
  HF_ENDPOINT: z.string().url().optional().default("https://hf-mirror.com"),
  QDRANT_URL: z.string().url().default("http://localhost:6333"),
  QDRANT_COLLECTION: z.string().min(1).default("faq_knowledge"),
});

const parsed = envSchema.parse(process.env);

const placeholderKeys = new Set(["", "your_deepseek_api_key", "sk-xxx"]);

export const config = {
  repoRoot: REPO_ROOT,
  port: parsed.PORT,
  deepseekApiKey: parsed.DEEPSEEK_API_KEY.trim(),
  hasDeepSeekKey: !placeholderKeys.has(parsed.DEEPSEEK_API_KEY.trim()),
  deepseekBaseUrl: parsed.DEEPSEEK_BASE_URL,
  deepseekModel: parsed.DEEPSEEK_MODEL,
  embeddingModel: parsed.EMBEDDING_MODEL,
  hfEndpoint: parsed.HF_ENDPOINT,
  qdrantUrl: parsed.QDRANT_URL,
  qdrantCollection: parsed.QDRANT_COLLECTION,
} as const;
