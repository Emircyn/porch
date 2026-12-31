import fs from "node:fs"
import path from "node:path"

import { getPlatformProxy } from "wrangler"

import type { Database } from "@/lib/db/client"

/** An empty D1 database in the real Workers runtime (the one `wrangler dev` uses), with every migration applied. */
export async function createTestDb() {
  const { env, dispose } = await getPlatformProxy<{ DB: Database }>({
    configPath: path.join(import.meta.dirname, "wrangler.json"),
    persist: false, // in memory
  })
  const db = env.DB
  const dir = path.join(import.meta.dirname, "../../migrations")
  for (const file of fs.readdirSync(dir).sort()) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8").replace(/^\s*--.*$/gm, "")
    await db.batch(sql.split(/;\s*$/m).filter((statement) => statement.trim()).map((statement) => db.prepare(statement)))
  }
  return { db, dispose }
}
