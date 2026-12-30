export { ApiError, isAbortError } from "@/lib/api/client"
import { connectionsApi } from "@/lib/api/connections"
import { documentsApi } from "@/lib/api/documents"
import { authApi } from "@/lib/api/auth"
import { settingsApi } from "@/lib/api/settings"
import { aiApi } from "@/lib/api/ai"
import { automationApi } from "@/lib/api/automation"
import { indexesApi } from "@/lib/api/indexes"

export const api = {
  ...connectionsApi,
  ...documentsApi,
  ...authApi,
  ...settingsApi,
  ...aiApi,
  ...automationApi,
  ...indexesApi,
}
