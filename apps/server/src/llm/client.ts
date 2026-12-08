import OpenAI from "openai";
import { config } from "../config.js";

let clientInstance: OpenAI | null = null;

/**
 * 获取配置好 DeepSeek 兼容地址的 OpenAI SDK 客户端。
 * 在真正发起对话请求时校验 DEEPSEEK_API_KEY，不阻塞离线入库与健康检查接口。
 */
export function getDeepSeekClient(): OpenAI {
  if (!config.hasDeepSeekKey) {
    throw new Error(
      "未配置有效的 DEEPSEEK_API_KEY，请在项目根目录 .env 文件中填写真实密钥后重启后端服务。"
    );
  }

  if (!clientInstance) {
    clientInstance = new OpenAI({
      apiKey: config.deepseekApiKey,
      baseURL: config.deepseekBaseUrl,
    });
  }

  return clientInstance;
}
