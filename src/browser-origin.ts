import type { FastifyInstance } from "fastify";

function canonicalOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if ((url.protocol === "http:" || url.protocol === "https:") && value === url.origin) return url.origin;
  } catch { /* Reject opaque or malformed origins. */ }
  return undefined;
}

export function registerBrowserOriginGuard(app: FastifyInstance, publicOrigin?: string): void {
  const configured = publicOrigin ? canonicalOrigin(publicOrigin) : undefined;
  if (publicOrigin && !configured) {
    throw new Error("KANBALONE_PUBLIC_ORIGIN must be an exact http(s) origin without a path or trailing slash");
  }
  app.addHook("onRequest", async (request, reply) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method) || !request.routeOptions.url?.startsWith("/api/")) return;
    const origin = request.headers.origin;
    let allowed = !["cross-site", "same-site"].includes(String(request.headers["sec-fetch-site"]));
    if (origin !== undefined) {
      let expected = configured;
      if (!expected) {
        // Fastify does not trust proxy headers. A TLS-terminating proxy uses the explicit public origin.
        const host = request.headers.host;
        if (host && !/[\s/?#@\\]/.test(host)) {
          try { expected = new URL(`${request.protocol}://${host}`).origin; } catch { /* Reject below. */ }
        }
      }
      allowed &&= canonicalOrigin(origin) !== undefined && origin === expected;
    }
    if (!allowed) {
      return reply.code(403).send({ error: "Cross-origin API requests are not allowed", code: "ORIGIN_NOT_ALLOWED" });
    }
  });
}
