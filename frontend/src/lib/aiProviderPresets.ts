import type { AIProvider } from "@/lib/types"

export interface AIProviderPreset {
  id: string
  label: string
  provider: Extract<AIProvider, "openai" | "anthropic">
  baseURL: string
  model: string
}

// Common mainland-China providers and compatible endpoints. This is a curated
// convenience list, not an official ranking; endpoints and model names remain
// editable and can be refreshed with the Load models button.
export const AI_PROVIDER_PRESETS: AIProviderPreset[] = [
  {
    id: "deepseek-openai",
    label: "DeepSeek 深度求索（OpenAI）",
    provider: "openai",
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    id: "deepseek-anthropic",
    label: "DeepSeek 深度求索（Anthropic）",
    provider: "anthropic",
    baseURL: "https://api.deepseek.com/anthropic/v1",
    model: "deepseek-chat",
  },
  {
    id: "qwen-openai",
    label: "通义千问 Qwen / 阿里云百炼（OpenAI）",
    provider: "openai",
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
  {
    id: "qwen-anthropic",
    label: "通义千问 Qwen / 阿里云百炼（Anthropic）",
    provider: "anthropic",
    baseURL: "https://dashscope.aliyuncs.com/apps/anthropic/v1",
    model: "qwen-plus",
  },
  {
    id: "kimi-openai",
    label: "Kimi 月之暗面（OpenAI）",
    provider: "openai",
    baseURL: "https://api.moonshot.cn/v1",
    model: "moonshot-v1-8k",
  },
  {
    id: "kimi-anthropic",
    label: "Kimi 月之暗面（Anthropic）",
    provider: "anthropic",
    baseURL: "https://api.moonshot.cn/anthropic/v1",
    model: "moonshot-v1-8k",
  },
  {
    id: "zhipu-openai",
    label: "智谱 GLM（OpenAI）",
    provider: "openai",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-plus",
  },
  {
    id: "doubao-openai",
    label: "豆包 / 火山方舟（OpenAI）",
    provider: "openai",
    baseURL: "https://ark.cn-beijing.volces.com/api/v3",
    model: "",
  },
  {
    id: "doubao-anthropic",
    label: "豆包 / 火山方舟（Anthropic）",
    provider: "anthropic",
    baseURL: "https://ark.cn-beijing.volces.com/api/v3/anthropic/v1",
    model: "",
  },
  {
    id: "qianfan-openai",
    label: "百度千帆 / 文心（OpenAI）",
    provider: "openai",
    baseURL: "https://qianfan.baidubce.com/v2",
    model: "ernie-4.0-8k",
  },
  {
    id: "hunyuan-openai",
    label: "腾讯混元（OpenAI）",
    provider: "openai",
    baseURL: "https://api.hunyuan.cloud.tencent.com/v1",
    model: "hunyuan-turbos-latest",
  },
  {
    id: "spark-openai",
    label: "讯飞星火（OpenAI）",
    provider: "openai",
    baseURL: "https://spark-api-open.xf-yun.com/v1",
    model: "generalv3.5",
  },
  {
    id: "minimax-openai",
    label: "MiniMax（OpenAI）",
    provider: "openai",
    baseURL: "https://api.minimaxi.com/v1",
    model: "",
  },
  {
    id: "minimax-anthropic",
    label: "MiniMax（Anthropic）",
    provider: "anthropic",
    baseURL: "https://api.minimaxi.com/anthropic/v1",
    model: "",
  },
  {
    id: "baichuan-openai",
    label: "百川智能（OpenAI）",
    provider: "openai",
    baseURL: "https://api.baichuan-ai.com/v1",
    model: "Baichuan4-Turbo",
  },
  {
    id: "stepfun-openai",
    label: "阶跃星辰 StepFun（OpenAI）",
    provider: "openai",
    baseURL: "https://api.stepfun.com/v1",
    model: "step-2-16k",
  },
  {
    id: "siliconflow-openai",
    label: "硅基流动 SiliconFlow（OpenAI）",
    provider: "openai",
    baseURL: "https://api.siliconflow.cn/v1",
    model: "deepseek-ai/DeepSeek-V3",
  },
  {
    id: "modelscope-openai",
    label: "魔搭社区 ModelScope（OpenAI）",
    provider: "openai",
    baseURL: "https://api-inference.modelscope.cn/v1",
    model: "",
  },
  {
    id: "longcat-openai",
    label: "长猫 LongCat（OpenAI）",
    provider: "openai",
    baseURL: "https://api.longcat.chat/openai/v1",
    model: "LongCat-2.6-Flash-Preview",
  },
  {
    id: "longcat-anthropic",
    label: "长猫 LongCat（Anthropic）",
    provider: "anthropic",
    baseURL: "https://api.longcat.chat/anthropic/v1",
    model: "LongCat-2.6-Flash-Preview",
  },
]
