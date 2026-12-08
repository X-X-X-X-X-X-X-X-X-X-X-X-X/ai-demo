import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config.js";
import { embedQuery, VECTOR_SIZE } from "./embedding.js";

export interface FaqChunkRecord {
  id: number;
  title: string;
  category: string;
  content: string;
  vector: number[];
}

export interface FaqSearchHit {
  id: number;
  score: number;
  title: string;
  category: string;
  content: string;
}

export interface SearchFaqOptions {
  query: string;
  topK?: number;
  category?: string;
  scoreThreshold?: number;
}

const qdrantClient = new QdrantClient({ url: config.qdrantUrl });

/**
 * 检测 Qdrant 服务可用性（供 /api/health 使用）。
 */
export async function checkQdrantHealth(): Promise<boolean> {
  try {
    await qdrantClient.getCollections();
    return true;
  } catch {
    return false;
  }
}

/**
 * 确保目标 Collection 存在。
 * 隐患提示：recreate=true 会清空旧集合并按当前 VECTOR_SIZE (512) 重建，仅用于全量离线入库脚本，切勿在在线请求路径调用。
 */
export async function ensureCollection(recreate: boolean): Promise<void> {
  const { collections } = await qdrantClient.getCollections();
  const exists = collections.some((item) => item.name === config.qdrantCollection);

  if (exists && recreate) {
    console.info(`[Qdrant] 重建集合: ${config.qdrantCollection}`);
    await qdrantClient.deleteCollection(config.qdrantCollection);
  }

  if (!exists || recreate) {
    await qdrantClient.createCollection(config.qdrantCollection, {
      vectors: {
        size: VECTOR_SIZE,
        distance: "Cosine",
      },
    });
    console.info(
      `[Qdrant] 已创建集合 ${config.qdrantCollection} (size=${VECTOR_SIZE}, distance=Cosine)`
    );
  }
}

/**
 * 批量写入 FAQ 切片及其 512 维向量。
 */
export async function upsertFaqChunks(chunks: FaqChunkRecord[]): Promise<void> {
  if (chunks.length === 0) {
    return;
  }

  await qdrantClient.upsert(config.qdrantCollection, {
    wait: true,
    points: chunks.map((chunk) => ({
      id: chunk.id,
      vector: chunk.vector,
      payload: {
        title: chunk.title,
        category: chunk.category,
        content: chunk.content,
      },
    })),
  });
}

/**
 * 执行 FAQ 语义向量检索。
 * 隐患提示：默认 scoreThreshold=0.45 用于过滤低相关噪声，防止模型基于弱相关片段产生幻觉；若后续调整模型或知识库风格需实测校准该阈值。
 */
export async function searchFaq(options: SearchFaqOptions): Promise<FaqSearchHit[]> {
  const topK = options.topK ?? 4;
  const scoreThreshold = options.scoreThreshold ?? 0.45;
  const queryVector = await embedQuery(options.query);

  const filter = options.category
    ? {
        must: [
          {
            key: "category",
            match: { value: options.category },
          },
        ],
      }
    : undefined;

  const results = await qdrantClient.query(config.qdrantCollection, {
    query: queryVector,
    limit: topK,
    score_threshold: scoreThreshold,
    with_payload: true,
    filter,
  });

  const hits: FaqSearchHit[] = results.points.map((point) => {
    const payload = (point.payload ?? {}) as Record<string, unknown>;
    return {
      id: Number(point.id),
      score: Number(point.score.toFixed(4)),
      title: String(payload.title ?? ""),
      category: String(payload.category ?? ""),
      content: String(payload.content ?? ""),
    };
  });

  const maxScore = hits.length > 0 ? hits[0].score : 0;
  console.info(
    `[Qdrant] 检索完成 query="${options.query}" topK=${topK} 命中=${hits.length} 最高分=${maxScore}`
  );

  return hits;
}
