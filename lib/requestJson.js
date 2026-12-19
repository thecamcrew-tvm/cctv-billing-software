import "server-only";

export const INVALID_JSON = Symbol("invalid JSON");

export async function readRequestJson(request) {
  try {
    return await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) return INVALID_JSON;
    throw error;
  }
}
