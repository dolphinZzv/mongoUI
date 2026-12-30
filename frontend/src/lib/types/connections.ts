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
