import { app } from "./app.js";
import { db } from "./db/kysely.js";
import { migrateToLatest } from "./db/migrator.js";
import { config } from "./config.js";

async function main(): Promise<void> {
  await migrateToLatest(db);
  app.listen(config.port, () => {
    console.log(`Meridian server listening on port ${config.port}`);
  });
}

main().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
