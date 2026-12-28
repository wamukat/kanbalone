import { AsyncLocalStorage } from "node:async_hooks";
import type { ServerResponse } from "node:http";
import type { FastifyInstance } from "fastify";

import type { Id, TicketMutationTarget } from "./types.js";

export type PublishBoardEvent = (boardId: Id, event?: string, affectedTicketIds?: readonly Id[]) => void;
type BoardEvent = { event: string; boardId?: Id; sentAt?: string; origin?: string; affectedTicketIds?: Id[] };
const mutationOrigin = new AsyncLocalStorage<string | undefined>();
const originPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function registerBoardEventOrigins(app: FastifyInstance): void {
  app.addHook("onRequest", (request, _reply, done) => {
    const origin = request.headers["x-kanbalone-mutation-origin"];
    const valid = request.routeOptions.url?.startsWith("/api/") && ["POST", "PUT", "PATCH", "DELETE"].includes(request.method)
      && typeof origin === "string" && origin.length === 36 && originPattern.test(origin);
    mutationOrigin.run(valid ? origin : undefined, done);
  });
}

export function publishTicketMutation(
  publish: PublishBoardEvent,
  boardIds: readonly Id[],
  tickets: readonly TicketMutationTarget[],
): void {
  const targets = new Map(boardIds.map(boardId => [boardId, new Set<Id>()]));
  for (const { boardId, ticketId } of tickets) {
    const ids = targets.get(boardId) ?? new Set<Id>();
    ids.add(ticketId);
    targets.set(boardId, ids);
  }
  for (const [boardId, ids] of targets) publish(boardId, undefined, [...ids]);
}

export class BoardEventHub {
  readonly #clients = new Map<Id, Set<ServerResponse>>();
  readonly #additionClients = new Set<ServerResponse>();
  readonly #customViewClients = new Set<ServerResponse>();

  addCustomViewClient = (response: ServerResponse): void => {
    this.#customViewClients.add(response);
    response.once("close", () => this.#customViewClients.delete(response));
  };

  publishCustomViews = (): void => {
    this.#broadcast(this.#customViewClients, { event: "views_updated" });
  };

  publishGlobalBoardUpdate = (boardId?: Id): void => {
    this.#broadcast(this.#customViewClients, { event: "board_updated", boardId });
  };

  addClient = (boardId: Id, response: ServerResponse, additions = false): void => {
    if (additions) this.#additionClients.add(response);
    const clients = this.#clients.get(boardId) ?? new Set<ServerResponse>();
    clients.add(response);
    this.#clients.set(boardId, clients);
  };

  removeClient = (boardId: Id, response: ServerResponse): void => {
    this.#additionClients.delete(response);
    const clients = this.#clients.get(boardId);
    if (!clients) {
      return;
    }
    clients.delete(response);
    if (clients.size === 0) {
      this.#clients.delete(boardId);
    }
  };

  publish: PublishBoardEvent = (boardId, event = "board_updated", affectedTicketIds) => {
    this.publishGlobalBoardUpdate(boardId);
    if (event === "board_created") {
      this.#broadcast(this.#additionClients, { event, boardId, sentAt: new Date().toISOString() });
    }
    const clients = this.#clients.get(boardId);
    if (!clients) return;
    const origin = mutationOrigin.getStore();
    this.#broadcast(clients, {
      boardId, event, sentAt: new Date().toISOString(),
      ...(affectedTicketIds?.length ? { affectedTicketIds: [...new Set(affectedTicketIds)], ...(origin ? { origin } : {}) } : {}),
    });
    if (clients.size === 0) this.#clients.delete(boardId);
  };

  #broadcast(clients: Set<ServerResponse>, data: BoardEvent): void {
    if (!clients.size) return;
    const payload = `data: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) {
      if (client.destroyed || client.writableEnded) {
        clients.delete(client);
        continue;
      }
      client.write(payload);
    }
  }

  close(): void {
    for (const clients of [...this.#clients.values(), this.#customViewClients]) {
      for (const client of clients) {
        if (!client.destroyed && !client.writableEnded) {
          client.end();
        }
      }
    }
    this.#clients.clear();
    this.#additionClients.clear();
    this.#customViewClients.clear();
  }
}
