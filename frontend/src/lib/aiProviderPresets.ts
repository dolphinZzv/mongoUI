import type { AIProvider } from "@/lib/types"

export interface AIProviderPreset {
  id: string
  label: string
  provider: Extract<AIProvider, "openai" | "anthropic" | "opencode">
  baseURL: string
  model: string
}

// Common mainland-China providers and compatible endpoints. This is a curated
// convenience list, not an official ranking; endpoints and model names remain
// editable and can be refreshed with the Load models button.
export function newOpenCodeSessionId(): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `ses_${random.replace(/-/g, "")}`
}

export const AI_PROVIDER_PRESETS: AIProviderPreset[] = [
  {
    id: "opencode-openai",
    label: "OpenCode（OpenAI 兼容）",
    provider: "opencode",
    baseURL: "https://opencode.ai/inference/openai/v1",
    model: "big-pickle",
  },
  {
    id: "opencode-anthropic",
    label: "OpenCode（Anthropic 兼容）",
    provider: "anthropic",
    baseURL: "https://opencode.ai/inference/anthropic/v1",
    model: "big-pickle",
  },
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
    id: "mimo-anthropic",
    label: "小米 MiMo（Anthropic）",
    provider: "anthropic",
    baseURL: "https://api.xiaomimimo.com/anthropic/v1",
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
    id: "mimo-openai",
    label: "小米 MiMo（OpenAI）",
    provider: "openai",
    baseURL: "https://api.xiaomimimo.com/v1",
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
