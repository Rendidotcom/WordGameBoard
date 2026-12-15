import type { IncomingMessage, ServerResponse } from "node:http";

export function getRequestUser(
  req: IncomingMessage,
  res: ServerResponse | null,
): Promise<{
  user: { id: string; email?: string; user_metadata?: Record<string, unknown> };
  accessToken: string;
} | null>;
