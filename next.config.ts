import type { NextConfig } from "next"

// Lets the dev server be opened through a tunnel such as Tailscale or ngrok (DEV_TUNNEL_HOST=host:port).
// Set DEV_TUNNEL_HOST in .env.local; unset in production, where these options do nothing.
const devTunnelHost = process.env.DEV_TUNNEL_HOST

// Once the site has its own domain, visitors of the Worker's old workers.dev address move there. /api stays put:
// Stripe does not follow redirects, so a webhook still pointed at the old address keeps working. "/" is served as
// a plain asset before the Worker runs, so it does not redirect; its canonical link names the new address.
// Temporary (307) on purpose: a permanent redirect stays in browsers and would outlive a rollback.
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
const ownDomain = siteUrl?.startsWith("https://") && !siteUrl.endsWith(".workers.dev")

const nextConfig: NextConfig = {
  ...(ownDomain && {
    redirects: async () => [
      {
        source: "/:first((?!api/|_next/)[^/]+)/:rest*",
        has: [{ type: "host" as const, value: "^porch\\.[a-z0-9-]+\\.workers\\.dev$" }],
        destination: `${siteUrl}/:first/:rest*`,
        permanent: false,
      },
    ],
  }),
  ...(devTunnelHost && {
    allowedDevOrigins: [devTunnelHost.split(":")[0]],
    experimental: { serverActions: { allowedOrigins: [devTunnelHost] } },
  }),
}

export default nextConfig

// Cloudflare bindings for `next dev` only; the production Worker gets the real ones.
if (process.env.NODE_ENV === "development") {
  import("@opennextjs/cloudflare").then((m) => m.initOpenNextCloudflareForDev())
}
