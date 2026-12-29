export interface SSHConfig {
  enabled: boolean
  host?: string
  port?: number
  user?: string
  authMethod?: "password" | "privateKey"
  password?: string
  privateKey?: string
  passphrase?: string
  knownHosts?: string
}

export interface Connection {
  id: string
  name: string
  uri: string
  color?: string
  readOnly?: boolean
  ssh?: SSHConfig
  createdAt: string
  updatedAt: string
  connected: boolean
}

export interface ConnectionInput {
  name: string
  uri: string
  color?: string
  readOnly?: boolean
  ssh?: SSHConfig
}

export interface DatabaseUserRole {
  role: string
  db: string
}

/** A MongoDB user stored in a database's system.users collection. */
export interface DatabaseUser {
  /** system.users._id, usually "<db>.<user>". */
  _id?: string
  user: string
  db: string
  roles: DatabaseUserRole[]
  mechanisms?: string[]
  customData?: unknown
}

export interface DatabaseUserInput {
  user: string
  password: string
  database: string
  roles: DatabaseUserRole[]
}

export interface DatabaseUserUpdate {
  database: string
  roles?: DatabaseUserRole[]
  /** Omit or leave empty to keep the current password. */
  password?: string
}

export interface DatabaseInfo {
  name: string
  sizeOnDisk: number
  empty: boolean
}

export interface DatabaseList {
  databases: DatabaseInfo[]
  totalSize: number
}

export interface CollectionInfo {
  name: string
  type?: string
  options?: Record<string, unknown>
  info?: Record<string, unknown>
  idIndex?: Record<string, unknown>
}

export type MongoDocument = Record<string, unknown>

export interface FindResult {
  documents: MongoDocument[]
  /** Omitted when the request used includeTotal=false. */
  total?: number
  skip: number
  limit: number
  /** Whether another page exists in the requested direction. */
  hasMore?: boolean
  /** Exclusive _id cursors for the neighbouring pages. */
  nextCursor?: unknown
  prevCursor?: unknown
  /** True when total came from estimatedDocumentCount (empty filter). */
  totalEstimated?: boolean
  durationMs?: number
}

export interface AggregateResult {
  documents: MongoDocument[]
  count: number
  skip?: number
  limit?: number
  hasMore?: boolean
  durationMs?: number
}

export interface FindRequest {
  filter?: unknown
  sort?: unknown
  projection?: unknown
  skip?: number
  limit?: number
  /** Defaults to true. Pagination can skip the count after the first page. */
  includeTotal?: boolean
  /** Exclusive _id cursors, honoured for plain {_id: 1|-1} sorts. */
  after?: unknown
  before?: unknown
}

export interface UpdateRequest {
  filter: unknown
  update: unknown
  many?: boolean
  upsert?: boolean
}

export interface DeleteRequest {
  filter: unknown
  many?: boolean
}

export interface FieldStat {
  name: string
  count: number
  types: Record<string, number>
}

export interface SchemaResult {
  sampled: number
  fields: FieldStat[]
}

export interface SQLResult {
  documents: MongoDocument[]
  count: number
  total: number
  skip: number
  limit: number
  columns: string[] | null
  mql: Record<string, unknown>
  hasMore?: boolean
  durationMs?: number
}

export interface ScriptStatementResult {
  statement: string
  ok: boolean
  kind: "documents" | "value" | "write" | "ack" | ""
  error?: string
  documents?: MongoDocument[]
  count?: number
  value?: unknown
}

export interface ScriptResult {
  results: ScriptStatementResult[]
  summary: string
  wrote: boolean
  stdout?: string[]
}

export type TransferFormat = "json" | "csv"

export interface ExportDownload {
  blob: Blob
  filename: string
  /** Present for CSV exports, where the server can know the count up front. */
  count?: number
}

export interface ImportResult {
  insertedCount: number
}

export interface CopyVerification {
  ok?: boolean
  error?: string
  sourceCount?: number
  targetCount?: number
  countMatch?: boolean
  sampled?: number
  sampleMatch?: boolean
  sourceHash?: string
  targetHash?: string
}

export interface CopyResult {
  copied: number
  targetDatabase: string
  targetCollection: string
  indexesCopied?: number
  warnings?: string[]
  verification?: CopyVerification
}

export type ExplainVerbosity = "queryPlanner" | "executionStats" | "allPlansExecution"

export interface ExplainRequest {
  type: "find" | "aggregate"
  filter?: unknown
  sort?: unknown
  projection?: unknown
  pipeline?: unknown
  skip?: number
  limit?: number
  verbosity?: ExplainVerbosity
}

export type AuthRole = "admin" | "readwrite" | "readonly"

export type AuthScope = "read" | "write" | "admin"

export interface AuthStatus {
  enabled: boolean
  authenticated: boolean
  needsSetup: boolean
  username?: string
  role?: AuthRole
  source?: string
  scopes?: AuthScope[]
  hasPassword?: boolean
  hasTOTP?: boolean
  /** True when the session exists but the screen is locked. */
  locked?: boolean
  passwordEnabled?: boolean
  totpEnabled?: boolean
  oidc?: { enabled: boolean; buttonLabel?: string }
}

export interface AuthSetup {
  secret: string
  otpauthUrl: string
  qr: string
}

export interface AuthUser {
  id: string
  username: string
  role: AuthRole
  createdAt: string
  source?: "password" | "totp" | "oidc"
  hasPassword?: boolean
  hasTOTP?: boolean
  email?: string
  connectionIds?: string[]
  connectionRoles?: Record<string, "readonly" | "readwrite">
}

export interface AuthToken {
  id: string
  name: string
  prefix: string
  scopes: AuthScope[]
  createdAt: string
  lastUsedAt?: string
  expiresAt?: string
}

export interface AuthTokenCreate {
  token: string
  info: AuthToken
}

export interface OIDCConfig {
  enabled: boolean
  issuer: string
  clientId: string
  clientSecret?: string
  redirectUrl?: string
  scopes?: string[]
  buttonLabel?: string
  tokenAuthMethod?: "client_secret_basic" | "client_secret_post"
  usernameClaim?: string
  groupsClaim?: string
  defaultRole: AuthRole
  adminGroups?: string[]
  readWriteGroups?: string[]
  readOnlyGroups?: string[]
  requireGroupMatch?: boolean
  allowedDomains?: string[]
  allowedEmails?: string[]
  requireVerifiedEmail?: boolean
  autoCreateUsers?: boolean
  syncRole?: boolean
  hasClientSecret?: boolean
}

export interface AuthUserSetup {
  id: string
  secret: string
  otpauthUrl: string
  qr: string
}

export interface BackupTask {
  id: string
  name: string
  connectionId: string
  database: string
  collection: string
  format: "json" | "csv"
  intervalMinutes: number
  enabled: boolean
  createdAt: string
  lastRun?: string
  lastStatus?: "ok" | "error"
  lastError?: string
  lastFile?: string
  lastCount?: number
  /** Transient: true while the task is currently running. */
  running?: boolean
}

export interface BackupFile {
  name: string
  size: number
  modified: string
}

export interface MCPSettings {
  enabled: boolean
  read: boolean
  write: boolean
}

export interface UpdateSettings {
  auto: boolean
  intervalMinutes: number
}

export interface UpdateStatus {
  current: string
  latest: string
  updateAvailable: boolean
  installedVersion: string
  restartRequired: boolean
  lastChecked: string
  lastError?: string
}

export interface UpdateState {
  settings: UpdateSettings
  status: UpdateStatus | null
}

export interface ChangelogChange {
  kind: string
  text: string
}

export interface ChangelogScreenshot {
  url: string
  alt: string
  caption?: string
}

export interface ChangelogEntry {
  version: string
  date: string
  title: string
  changes: ChangelogChange[]
  screenshots?: ChangelogScreenshot[]
}

export interface ChangelogResult {
  currentVersion: string
  entries: ChangelogEntry[]
}

export interface MemorySettings {
  enabled: boolean
  path: string
  maxChars: number
}

export interface MemoryState {
  content: string
  settings: MemorySettings
  path: string
}

export interface MemoryUpdateInput {
  content?: string
  enabled?: boolean
  path?: string
  maxChars?: number
}

export interface FeedbackInput {
  title: string
  body: string
}

export interface FeedbackResult {
  url: string
}

export type AliasKind = "database" | "collection"

export interface AliasState {
  databases: Record<string, string>
  collections: Record<string, string>
}

export interface AliasUpdate {
  kind: AliasKind
  connectionId: string
  database: string
  collection?: string
  alias: string
}

export type AIProvider = "openai" | "gemini" | "anthropic" | "opencode" | "adk"

export interface AIModel {
  id: string
  name?: string
}

export type OpenAIAPIMode = "chat" | "responses"

export interface AISettings {
  provider: AIProvider | ""
  baseURL: string
  model: string
  apiMode: OpenAIAPIMode | ""
  adkEndpoint: string
  adkAppName: string
  adkUserID: string
  openCodeSessionID: string
  systemPrompt: string
  chatHistoryMode: "local" | "server"
  allowAgentJS: boolean
  allowAgentScript: boolean
  handoffMode: "auto" | "manual"
  handoffMessageThreshold: number
  handoffTokenThreshold: number
  handoffCharThreshold: number
  handoffPrompt: string
  agentMaxSteps: number
  agentTurnTimeoutSeconds: number
  agentCommandWaitSeconds: number
  agentScriptTimeoutSeconds: number
  agentToolResultMaxChars: number
  handoffTimeoutSeconds: number
  handoffTranscriptMaxChars: number
  handoffSummaryMaxChars: number
  aiRequestTimeoutSeconds: number
  agentSupported: boolean
  hasAPIKey: boolean
  hasADKToken: boolean
}

export interface AISettingsInput {
  provider: AIProvider | ""
  baseURL: string
  model: string
  apiMode: OpenAIAPIMode | ""
  apiKey?: string
  clearAPIKey?: boolean
  adkEndpoint: string
  adkAppName: string
  adkUserID: string
  adkToken?: string
  clearADKToken?: boolean
  openCodeSessionID?: string
  systemPrompt?: string
  chatHistoryMode?: "local" | "server"
  allowAgentJS?: boolean
  allowAgentScript?: boolean
  handoffMode?: "auto" | "manual"
  handoffMessageThreshold?: number
  handoffTokenThreshold?: number
  handoffCharThreshold?: number
  handoffPrompt?: string
  agentMaxSteps?: number
  agentTurnTimeoutSeconds?: number
  agentCommandWaitSeconds?: number
  agentScriptTimeoutSeconds?: number
  agentToolResultMaxChars?: number
  handoffTimeoutSeconds?: number
  handoffTranscriptMaxChars?: number
  handoffSummaryMaxChars?: number
  aiRequestTimeoutSeconds?: number
}

export interface AIProfile {
  id: string
  name: string
  provider: AIProvider | ""
  baseURL: string
  model: string
  apiMode: OpenAIAPIMode | ""
  adkEndpoint: string
  adkAppName: string
  adkUserID: string
  openCodeSessionID: string
  hasAPIKey: boolean
  hasADKToken: boolean
  apiKeyMasked: string
  adkTokenMasked: string
  updatedAt: string
}

export interface AIProfileInput {
  id?: string
  name: string
  provider: AIProvider | ""
  baseURL?: string
  model?: string
  apiMode?: OpenAIAPIMode | ""
  apiKey?: string
  clearAPIKey?: boolean
  adkEndpoint?: string
  adkAppName?: string
  adkUserID?: string
  adkToken?: string
  clearADKToken?: boolean
  openCodeSessionID?: string
}

export interface AIProfileList {
  activeProfileId: string
  profiles: AIProfile[]
}

export interface AIProfileSelectResult {
  activeProfileId: string
  settings: AISettings
}

export interface AgentConversationSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

export interface AgentConversation extends AgentConversationSummary {
  messages: unknown[]
  revision: number
}

export interface AITestResult {
  provider: string
  model: string
}

export interface AIFilterInput {
  description: string
  connectionId: string
  database: string
  collection: string
  fields: string[]
  fieldTypes: Record<string, string>
}

export interface AIFilterResult {
  filter: Record<string, unknown>
  provider: string
  model: string
}

export interface AIFixMQLInput {
  query: string
  error: string
  description?: string
  connectionId: string
  database: string
  collection: string
  fields: string[]
  fieldTypes: Record<string, string>
}

export interface AlertRule {
  id: string
  name: string
  connectionId: string
  database: string
  collection: string
  filter: string
  metric: "count" | "value"
  pipeline?: string
  valueField?: string
  operator: "above" | "below"
  threshold: number
  intervalSeconds: number
  cooldownSeconds: number
  webhookUrl?: string
  webhookSecret?: string
  hasWebhookSecret?: boolean
  emailTo?: string
  enabled: boolean
}

export interface AlertRuntimeState {
  lastRun?: string
  lastValue?: string
  lastError?: string
  lastTriggered?: string
  triggered?: boolean
}

export interface ReportRule {
  id: string
  name: string
  connectionId: string
  database: string
  collection: string
  filter?: string
  pipeline?: string
  limit?: number
  intervalSeconds: number
  webhookUrl?: string
  webhookSecret?: string
  hasWebhookSecret?: boolean
  emailTo?: string
  enabled: boolean
}

export interface ReportRuntimeState {
  lastRun?: string
  lastStatus?: string
  lastError?: string
  lastCount?: number
}

export interface RunbookRule {
  id: string
  name: string
  connectionId: string
  database: string
  script: string
  intervalSeconds: number
  timeoutSeconds: number
  enabled: boolean
}

export interface RunbookRuntimeState {
  lastRun?: string
  lastStatus?: string
  lastError?: string
  history?: { at: string; status: string; durationMs: number; error?: string }[]
}

export interface SavedQuery {
  id: string
  name: string
  kind: "sql" | "aggregation" | "mql"
  text: string
  updatedAt?: string
  updatedBy?: string
}

export interface SMTPSettings {
  enabled: boolean
  host: string
  port: number
  username: string
  from: string
  hasPassword?: boolean
  password?: string
}

export interface ValidatorState {
  validator?: unknown
  validationLevel?: string
  validationAction?: string
}

export interface IndexStat {
  name: string
  key: Record<string, unknown>
  host?: string
  accesses?: { ops?: number; since?: string }
  [key: string]: unknown
}

export interface IndexInfo {
  v?: number
  key: Record<string, unknown>
  name: string
  unique?: boolean
  sparse?: boolean
  hidden?: boolean
  expireAfterSeconds?: number
  partialFilterExpression?: unknown
  collation?: unknown
  weights?: Record<string, number>
  default_language?: string
  language_override?: string
  wildcardProjection?: unknown
  [key: string]: unknown
}

export type Selection =
  | { kind: "welcome" }
  | { kind: "dashboard" }
  | { kind: "connection"; connectionId: string }
  | { kind: "collection"; connectionId: string; database: string; collection: string }

export interface SearchHit {
  collection: string
  count: number
  sample: MongoDocument[]
}

export interface ProfileResult {
  enabled: boolean
  entries: MongoDocument[]
}

export interface AIProposal {
  id: string
  tool: string
  operation: "insert" | "update" | "delete" | string
  connectionId: string
  database: string
  collection: string
  summary: string
  count: number
  rollbackable: boolean
  preview: unknown
  status: "pending" | "approved" | "applying" | "applied" | "failed" | "rejected" | "rolled_back" | string
  createdBy?: string
  createdAt?: string
  updatedAt?: string
  approvedBy?: string
  approvedAt?: string
  rejectedBy?: string
  appliedAt?: string
  rolledBackAt?: string
  error?: string
  result?: string
}

export interface AuditEntry {
  time: string
  actor?: string
  tokenId?: string
  ip?: string
  connectionId?: string
  database?: string
  collection?: string
  method: string
  operation: string
  path: string
  status: number
  error?: string
}

export interface SearchResult {
  term: string
  mode: "value" | "field"
  results: SearchHit[]
  scanned?: number
  totalCollections?: number
  truncated?: boolean
  timedOut?: boolean
  failed?: number
  durationMs?: number
}

/** A named, team-shared dashboard layout over pinned chart views. */
export interface DashboardConfig {
  id: string
  name: string
  order?: string[]
  spans?: Record<string, number>
  hidden?: string[]
  filter?: string
  /** Rolling time window in minutes; null keeps each chart's own setting. */
  range?: number | null
  refresh?: number
  updatedAt?: string
  updatedBy?: string
}

export interface DashboardList {
  version: number
  dashboards: DashboardConfig[]
}
