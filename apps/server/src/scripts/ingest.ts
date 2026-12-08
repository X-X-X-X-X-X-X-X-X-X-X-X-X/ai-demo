import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { embedDocument } from "../vector/embedding.js";
import {
  ensureCollection,
  searchFaq,
  upsertFaqChunks,
  type FaqChunkRecord,
} from "../vector/qdrant.js";

interface ParsedFaqSection {
  category: string;
  title: string;
  content: string;
}

/**
 * 解析 knowledge/faq.md：按二级标题 `## [分类] 问题标题` 切分为独立 FAQ 条目。
 */
function parseFaqMarkdown(markdown: string): ParsedFaqSection[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const sections: ParsedFaqSection[] = [];
  let currentHeader: { category: string; title: string } | null = null;
  let bodyLines: string[] = [];

  const flush = () => {
    if (!currentHeader) return;
    const body = bodyLines.join("\n").trim();
    if (!body) return;
    sections.push({
      category: currentHeader.category,
      title: currentHeader.title,
      content: `分类：${currentHeader.category}\n问题：${currentHeader.title}\n解答：\n${body}`,
    });
  };

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(?:\[([^\]]+)\]\s*)?(.+)$/);
    if (headingMatch) {
      flush();
      currentHeader = {
        category: (headingMatch[1] ?? "通用").trim(),
        title: headingMatch[2].trim(),
      };
      bodyLines = [];
      continue;
    }

    if (currentHeader) {
      bodyLines.push(line);
    }
  }

  flush();
  return sections;
}

async function main(): Promise<void> {
  const faqPath = path.join(config.repoRoot, "knowledge", "faq.md");
  console.info(`[Ingest] 读取知识库文档: ${faqPath}`);
  const rawMarkdown = await fs.readFile(faqPath, "utf-8");

  const parsedSections = parseFaqMarkdown(rawMarkdown);
  if (parsedSections.length === 0) {
    throw new Error("未在 knowledge/faq.md 中解析到任何 `##` FAQ 条目");
  }

  console.info(`[Ingest] 共解析出 ${parsedSections.length} 条 FAQ 切片，开始生成本地向量...`);
  await ensureCollection(true);

  const records: FaqChunkRecord[] = [];
  for (let i = 0; i < parsedSections.length; i++) {
    const item = parsedSections[i];
    const vector = await embedDocument(item.content);
    records.push({
      id: i + 1,
      category: item.category,
      title: item.title,
      content: item.content,
      vector,
    });
    console.info(`[Ingest] (${i + 1}/${parsedSections.length}) 已向量化 [${item.category}] ${item.title}`);
  }

  await upsertFaqChunks(records);
  console.info(`[Ingest] 成功写入 ${records.length} 条 FAQ 到 Qdrant 集合 ${config.qdrantCollection}`);

  // 执行一次示例查询以自检端到端向量检索链路
  const testHits = await searchFaq({ query: "我想申请退款", topK: 3 });
  console.info("[Ingest] 示例自检 query='我想申请退款' 命中结果:");
  for (const hit of testHits) {
    console.info(`  - score=${hit.score} [${hit.category}] ${hit.title}`);
  }
}

main().catch((error) => {
  console.error("[Ingest] 入库失败:", error);
  process.exit(1);
});
