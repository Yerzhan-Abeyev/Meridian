import express from "express";
import { requestId } from "./middleware/requestId.js";
import { errorHandler } from "./middleware/errorHandler.js";

export const app = express();

app.use(express.json());
app.use(requestId);

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

// Feature routers mount here in later PRs.

app.use(errorHandler); // MUST be registered last
