import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto"

// scrypt with N=4096, r=8, p=1: 4 MiB of memory and about 5 ms of CPU in the Workers runtime. The free plan allows
// 10 ms per request, so this is as much as sign-in can spend and still answer. It is below what OWASP recommends
// (N=8192 with p=10, or more); on a paid plan raise N. Each hash carries its own parameters, so old passwords keep
// working after a change and are hashed again at the next sign-in. PBKDF2 at the same cost would be easier to
// crack: it needs no memory, which is what makes graphics cards slow at scrypt.
const CURRENT = { N: 4096, r: 8, p: 1 }
const KEY_BYTES = 32

type Params = typeof CURRENT

const derive = (password: string, salt: Buffer, { N, r, p }: Params) =>
  scryptSync(password.normalize("NFKC"), salt, KEY_BYTES, { N, r, p, maxmem: 256 * N * r })

/** "scrypt$N$r$p$salt$key", salt and key in base64. */
export function hashPassword(password: string, params: Params = CURRENT) {
  const salt = randomBytes(16)
  const key = derive(password, salt, params)
  return ["scrypt", params.N, params.r, params.p, salt.toString("base64"), key.toString("base64")].join("$")
}

// Stands in when there is no account or it has no password, so a wrong e-mail takes as long as a wrong password.
const nobody = `scrypt$${CURRENT.N}$${CURRENT.r}$${CURRENT.p}$${"A".repeat(22)}==$${"A".repeat(43)}=`

/** `outdated` means the hash used other parameters than today's and should be replaced. */
export function verifyPassword(password: string, stored: string | null | undefined) {
  const [scheme, N, r, p, salt, key] = (stored ?? nobody).split("$")
  if (scheme !== "scrypt") throw new Error("Unknown password hash")
  const params = { N: Number(N), r: Number(r), p: Number(p) }
  const matches = timingSafeEqual(derive(password, Buffer.from(salt, "base64"), params), Buffer.from(key, "base64"))
  return {
    ok: matches && Boolean(stored),
    outdated: params.N !== CURRENT.N || params.r !== CURRENT.r || params.p !== CURRENT.p,
  }
}
