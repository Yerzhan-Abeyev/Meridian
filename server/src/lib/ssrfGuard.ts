import net from "node:net";
import dns from "node:dns/promises";
import { config } from "../config.js";
import { ApiError } from "./errors.js";

function ipv4IsPrivate(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true; // treat malformed as unsafe
  const [a, b] = p as [number, number, number, number];
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function ipv6IsPrivate(ip: string): boolean {
  const v = ip.toLowerCase().split("%")[0] ?? ip; // strip zone id
  if (v === "::1" || v === "::") return true;
  if (v.startsWith("fe80")) return true; // link-local
  if (v.startsWith("fc") || v.startsWith("fd")) return true; // unique-local fc00::/7
  // IPv4-mapped (::ffff:a.b.c.d)
  const mappedV4 = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (mappedV4) return ipv4IsPrivate(mappedV4);
  return false;
}

function ipIsPrivate(ip: string): boolean {
  const fam = net.isIP(ip);
  if (fam === 4) return ipv4IsPrivate(ip);
  if (fam === 6) return ipv6IsPrivate(ip);
  return true; // not an IP we understand — unsafe
}

export async function assertUrlAllowed(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ApiError(400, "BLOCKED_URL", "Malformed URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiError(400, "BLOCKED_URL", `Disallowed protocol: ${url.protocol}`);
  }

  // Explicitly-allowed Ollama host (dev is loopback) — checked before private ranges.
  const ollamaHost = new URL(config.ollamaBaseUrl).host;
  if (url.host === ollamaHost) return url;

  // WHATWG URL keeps IPv6 hosts bracketed (`[::1]`), which net.isIP does not
  // recognize — strip the brackets so an IPv6 literal is treated as a literal
  // (blocked directly) instead of being DNS-resolved (which throws a raw
  // getaddrinfo error rather than our ApiError, and differs across platforms).
  const host = url.hostname;
  const literalHost = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  const literals =
    net.isIP(literalHost) !== 0
      ? [literalHost]
      : (await dns.lookup(literalHost, { all: true })).map((r) => r.address);

  for (const ip of literals) {
    if (ipIsPrivate(ip)) {
      throw new ApiError(400, "BLOCKED_URL", `Blocked internal address for host ${host}`);
    }
  }
  return url;
}
