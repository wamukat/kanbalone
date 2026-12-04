import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import type { AppMeta } from "../app-meta.js";

export const apiDocumentationLinks = { openapi: "/openapi.json", docs: "/api/docs" } as const;

type OpenApiDocument = {
  info?: { version?: string };
  servers?: Array<{ url: string }>;
};

export function registerApiDiscoveryRoutes(app: FastifyInstance, meta: AppMeta, openApiFile?: string): void {
  const builtFile = new URL("../../openapi.json", import.meta.url);
  const sourceDevFile = new URL("../../dist/openapi.json", import.meta.url);
  const file = openApiFile ?? (existsSync(builtFile) ? builtFile : sourceDevFile);
  let document: OpenApiDocument | undefined;

  app.get(apiDocumentationLinks.openapi, async () => {
    if (document) return document;
    const bundled = JSON.parse(await readFile(file, "utf8")) as OpenApiDocument;
    if (bundled.info?.version !== meta.version) {
      throw new Error("The bundled OpenAPI version does not match the application version");
    }
    // API tools should use the origin that served this document.
    document = { ...bundled, servers: [{ url: "/" }] };
    return document;
  });

  app.get(apiDocumentationLinks.docs, async () => ({
    ...meta,
    links: { ...apiDocumentationLinks, health: "/api/health", meta: "/api/meta", boards: "/api/boards" },
    pagination: {
      boardTickets: "On GET /api/boards/{boardId}/tickets, start with ?limit=50. If page.nextCursor is non-null, pass it as cursor and include limit again. You may change the limit, but keep the same board, filters and order. See the operation in OpenAPI for the limit range.",
      ticketComments: "On GET /api/tickets/{ticketId}/comments, limit caps the results. See the operation in OpenAPI for the limit range and order values.",
    },
  }));
}
