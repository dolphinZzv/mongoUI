// Aggregated locale dictionary; feature strings live in ./locales/en/<domain>.ts.
import common from "./locales/en/common"
import connections from "./locales/en/connections"
import documents from "./locales/en/documents"
import query from "./locales/en/query"
import dataTools from "./locales/en/dataTools"
import chart from "./locales/en/chart"
import agent from "./locales/en/agent"
import settings from "./locales/en/settings"
import dashboard from "./locales/en/dashboard"

const en: Record<string, string> = {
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

export default en
