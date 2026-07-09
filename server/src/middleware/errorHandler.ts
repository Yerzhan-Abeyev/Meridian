import type { ErrorRequestHandler } from "express";
import { ApiError } from "../lib/errors.js";

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;

  if (err instanceof ApiError) {
    // 5xx ApiErrors are worth logging with their details; 4xx are client faults.
    if (err.status >= 500) console.error(`[${requestId}] ${err.code}: ${err.message}`, err.details);
    res.status(err.status).json({ error: { code: err.code, message: err.message, requestId } });
    return;
  }

  console.error(`[${requestId}] unhandled error:`, err);
  res.status(500).json({
    error: { code: "INTERNAL", message: "Internal server error", requestId },
  });
};
