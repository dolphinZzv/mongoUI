// Aggregated locale dictionary; feature strings live in ./locales/zh/<domain>.ts.
import common from "./locales/zh/common"
import connections from "./locales/zh/connections"
import documents from "./locales/zh/documents"
import query from "./locales/zh/query"
import dataTools from "./locales/zh/dataTools"
import chart from "./locales/zh/chart"
import agent from "./locales/zh/agent"
import settings from "./locales/zh/settings"
import dashboard from "./locales/zh/dashboard"

const zh: Record<string, string> = {
  ...common,
  ...connections,
  ...documents,
  ...query,
  ...dataTools,
  ...chart,
  ...agent,
  ...settings,
  ...dashboard,
}

export default zh
