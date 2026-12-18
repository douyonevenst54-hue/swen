/**
 * The client's IP address as reported by the proxy in front of the server.
 * On Vercel the platform sets x-forwarded-for / x-real-ip itself; behind
 * another proxy, make sure it overwrites these headers, or clients can pick
 * their own value.
 */
export function clientIp(h: Pick<Headers, "get">): string | null {
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || h.get("x-real-ip")?.trim() || "";
  return ip ? ip.slice(0, 64) : null;
}
