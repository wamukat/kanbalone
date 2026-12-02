export class PortableImportError extends Error {
  // A completion mismatch historically carries 409 for direct DB callers.
  constructor(message: string, readonly statusCode?: 409) {
    super(message);
  }
}
