import type Database from "better-sqlite3";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { listCustomViews } from "../db-modules/custom-views.js";

export function registerWebRoutes(app: FastifyInstance, sqlite: Database.Database): void {
  function sendShell(_request: FastifyRequest, reply: FastifyReply) {
    // The HTML selects the current hashed assets, so it must be read after a rebuild.
    return reply.header("Cache-Control", "no-cache").sendFile("index.html", {
      cacheControl: false,
      etag: false,
      lastModified: false,
    });
  }

  for (const url of ["/", "/index.html", "/boards/:boardId", "/boards/:boardId/list", "/boards/:boardId/group", "/boards/:boardId/flow", "/groups/:groupId", "/tickets/:ticketId", "/inbox/:viewId", "/activity", "/activity/"]) {
    app.get(url, sendShell);
  }

  for (const url of ["/inbox", "/inbox/", "/views", "/views/"]) {
    app.get(url, async (request, reply) => {
      const first = listCustomViews(sqlite)[0];
      return reply.header("Cache-Control", "no-store").redirect(`/inbox/${first?.id ?? "new"}${search(request)}`);
    });
  }
  for (const url of ["/views/:viewId", "/views/:viewId/", "/inbox/:viewId/"]) {
    app.get<{ Params: { viewId: string } }>(url, async (request, reply) => {
      const { viewId } = request.params;
      if (!/^(new|[1-9]\d*)$/.test(viewId)) return reply.callNotFound();
      return reply.redirect(`/inbox/${viewId}${search(request)}`);
    });
  }
}

function search(request: FastifyRequest) {
  const start = request.url.indexOf("?");
  return start < 0 ? "" : request.url.slice(start);
}
