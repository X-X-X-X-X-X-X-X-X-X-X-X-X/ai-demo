import path from "node:path";
import {
  env as transformersEnv,
  pipeline,
  type FeatureExtractionPipeline,
} from "@huggingface/transformers";
import { config } from "../config.js";

/**
 * Xenova/bge-small-zh-v1.5 输出固定为 512 维向量。
 * 隐患提示：若后续更换其他 Embedding 模型，必须同步修改此处维度并重建 Qdrant Collection，否则写入或检索会因维度不匹配直接报错。
 */
export const VECTOR_SIZE = 512;

/**
 * BGE 中文检索模型规范：仅检索 Query 需要拼接指令前缀，入库文档切片不加前缀。
 */
const BGE_QUERY_PREFIX = "为这个句子生成表示以用于检索相关文章：";

// 显式指定模型缓存目录与 HuggingFace 镜像地址（仅设 process.env.HF_ENDPOINT 在 transformers.js v3 中可能不生效）
transformersEnv.cacheDir = path.join(config.repoRoot, ".cache", "transformers");
if (config.hfEndpoint) {
  transformersEnv.remoteHost = `${config.hfEndpoint.replace(/\/+$/, "")}/`;
}

// 模块级单例 Promise：防止服务并发请求时重复加载 ONNX 模型造成高延迟与内存溢出（OOM）
let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;
let embeddingReady = false;

async function getExtractor(): Promise<FeatureExtractionPipeline> {
  if (!extractorPromise) {
    console.info(`[Embedding] 开始加载本地向量模型: ${config.embeddingModel}`);
    extractorPromise = pipeline("feature-extraction", config.embeddingModel, {
      dtype: "fp32",
    })
      .then((instance) => {
        embeddingReady = true;
        console.info(`[Embedding] 模型加载完成，已就绪`);
        return instance;
      })
      .catch((error) => {
        // 加载失败时清空缓存 Promise，允许后续请求或重试恢复
        extractorPromise = null;
        embeddingReady = false;
        throw error;
      });
  }
  return extractorPromise;
}

/**
 * 服务启动预热：提前触发模型加载，避免首位用户提问时长时间冷启动阻塞。
 */
export async function warmupEmbedding(): Promise<void> {
  await getExtractor();
}

export function isEmbeddingReady(): boolean {
  return embeddingReady;
}

async function computeEmbedding(text: string): Promise<number[]> {
  const extractor = await getExtractor();
  const output = await extractor(text, {
    pooling: "cls",
    normalize: true,
  });
  return Array.from(output.data as Float32Array);
}

/**
 * 生成入库文档向量（不拼接检索指令前缀）。
 */
export async function embedDocument(text: string): Promise<number[]> {
  return computeEmbedding(text);
}

/**
 * 生成检索 Query 向量（自动拼接 BGE 中文检索前缀以提升召回精度）。
 */
export async function embedQuery(query: string): Promise<number[]> {
  return computeEmbedding(`${BGE_QUERY_PREFIX}${query}`);
}
