import type { RequestHandler } from "express";
import { randomUUID } from "node:crypto";

// Assigns a request id (honoring an inbound X-Request-Id if sane), stashes it on
// res.locals for the error handler, and echoes it back on the response.
export const requestId: RequestHandler = (req, res, next) => {
  const inbound = req.header("x-request-id");
  const id = inbound && inbound.length > 0 && inbound.length <= 200 ? inbound : randomUUID();
  res.locals.requestId = id;
  res.setHeader("x-request-id", id);
  next();
};
