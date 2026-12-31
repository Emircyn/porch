import { timingSafeEqual } from "node:crypto"

export type GitHubIdentity = { id: number; username: string; name: string | null; email: string }

/** GitHub sign-in is optional: it needs an OAuth app's id and secret. */
export function githubApp() {
  const id = process.env.GITHUB_CLIENT_ID
  const secret = process.env.GITHUB_CLIENT_SECRET
  return id && secret ? { id, secret } : null
}

/**
 * Whether the login and sign-up pages offer it. They are static, so this is settled when they are built;
 * scripts/deploy.mjs passes GITHUB_LOGIN=1 when the Worker already holds both secrets.
 */
export const githubButton = process.env.GITHUB_LOGIN === "1" || githubApp() !== null

export function authorizeUrl(clientId: string, state: string, redirectUri: string) {
  const url = new URL("https://github.com/login/oauth/authorize")
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "read:user user:email",
    state,
  }).toString()
  return url.toString()
}

export function sameState(expected: string, received: string) {
  const a = Buffer.from(expected)
  const b = Buffer.from(received)
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b)
}

/** Trades the one-time code for the person's GitHub id and primary verified e-mail. Null when any step fails. */
export async function fetchIdentity(app: { id: string; secret: string }, code: string): Promise<GitHubIdentity | null> {
  const exchange = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: app.id, client_secret: app.secret, code }),
  })
  const { access_token: token } = exchange.ok ? ((await exchange.json()) as { access_token?: string }) : {}
  if (!token) return null

  // GitHub refuses API calls without a User-Agent.
  const headers = { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "User-Agent": "porch" }
  const [user, emails] = await Promise.all([
    fetch("https://api.github.com/user", { headers }),
    fetch("https://api.github.com/user/emails", { headers }),
  ])
  if (!user.ok || !emails.ok) return null
  const { id, login, name } = (await user.json()) as { id: number; login: string; name: string | null }
  const primary = ((await emails.json()) as { email: string; primary: boolean; verified: boolean }[]).find(
    (entry) => entry.primary && entry.verified
  )
  return primary ? { id, username: login, name, email: primary.email } : null
}
