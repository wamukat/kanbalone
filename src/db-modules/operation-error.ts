/** Expected domain failures. Storage and programming errors must not become 4xx. */
export class OperationError extends Error {
  constructor(
    message: string,
    readonly statusCode: 400 | 404 | 409 | 412 | 428,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "OperationError";
  }
}

export function missingResource(resource: "Board" | "Lane" | "Tag" | "Ticket" | "Comment"): OperationError {
  return new OperationError(`${resource} not found`, 404, `${resource.toUpperCase()}_NOT_FOUND`);
}

export function rethrowTagWriteError(error: unknown): never {
  if (error instanceof Error && "code" in error && error.code === "SQLITE_CONSTRAINT_UNIQUE" &&
      error.message === "UNIQUE constraint failed: tags.board_id, tags.name") {
    throw new OperationError("tag already exists", 409, "TAG_NAME_EXISTS");
  }
  throw error;
}
