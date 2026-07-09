import type { RequestHandler } from "express";
import type { ZodType } from "zod";
import { ApiError } from "../lib/errors.js";

export interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

// res.locals.validated holds the parsed sources for downstream handlers.
export const validate =
  (schemas: ValidationSchemas): RequestHandler =>
  (req, res, next) => {
    const validated: { body?: unknown; query?: unknown; params?: unknown } = {};

    for (const source of ["body", "query", "params"] as const) {
      const schema = schemas[source];
      if (!schema) continue;
      const result = schema.safeParse(req[source]);
      if (!result.success) {
        next(new ApiError(422, "VALIDATION_ERROR", `Invalid request ${source}`, result.error.issues));
        return;
      }
      validated[source] = result.data;
      if (source === "body") req.body = result.data; // body is writable; query/params are not
    }

    res.locals.validated = validated;
    next();
  };
