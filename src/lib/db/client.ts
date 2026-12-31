import { getCloudflareContext } from "@opennextjs/cloudflare"

/** The part of Cloudflare's D1 binding this app uses. */
export type Database = {
  prepare(sql: string): Statement
  /** Runs the statements in order as one transaction: all of them happen, or none. */
  batch<T = unknown>(statements: Statement[]): Promise<Result<T>[]>
}
export type Statement = {
  bind(...values: (string | number | null | ArrayBuffer)[]): Statement
  first<T>(): Promise<T | null>
  all<T>(): Promise<Result<T>>
  run(): Promise<Result<unknown>>
}
type Result<T> = { results: T[]; meta: { changes: number } }

declare global {
  interface CloudflareEnv {
    DB: Database
  }
}

/** The D1 database bound to the Worker (`DB` in wrangler.jsonc). `next dev` gets a local copy of it. */
export function getDb(): Database {
  return getCloudflareContext().env.DB
}

export type Rule = "demo" | "link_limit" | "pro_theme" | "pro_required" | "username_taken" | "username_invalid" | "email_taken"

/** A change the rules don't allow, as opposed to a database that failed. */
export class RuleError extends Error {
  constructor(public readonly rule: Rule) {
    super(`Not allowed: ${rule}`)
    this.name = "RuleError"
  }
}

/** Turns SQLite's "UNIQUE constraint failed: <table.column>" into a RuleError; anything else is rethrown. */
export function onConflict(error: unknown, columns: Record<string, Rule>): never {
  const message = error instanceof Error ? error.message : ""
  const column = /UNIQUE constraint failed: (\w+\.\w+)/.exec(message)?.[1]
  if (column && columns[column]) throw new RuleError(columns[column])
  throw error
}

/**
 * Writes carry their rules in the WHERE clause, so a rule and its write are one atomic statement. Only when a write
 * changed nothing does this ask again, to tell the read-only demo account from the other reasons.
 */
export async function isDemo(db: Database, userId: string) {
  return (await db.prepare("select 1 from profiles where id = ? and is_demo = 1").bind(userId).first()) !== null
}
