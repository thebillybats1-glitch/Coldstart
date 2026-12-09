import type { IncomingMessage, ServerResponse } from "node:http";
import { handleHealth } from "../lib/api/handlers.js";

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  await handleHealth(req, res);
}
