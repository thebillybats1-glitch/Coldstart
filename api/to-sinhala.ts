import type { IncomingMessage, ServerResponse } from "node:http";
import { handleToSinhala } from "../lib/api/handlers.js";

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  await handleToSinhala(req, res);
}
