import { app } from "./app.js";
import { db } from "./db/kysely.js";
import { migrateToLatest } from "./db/migrator.js";

const PORT = Number(process.env.PORT) || 3001;

async function main(): Promise<void> {
  await migrateToLatest(db);
  app.listen(PORT, () => {
    console.log(`Meridian server listening on port ${PORT}`);
  });
}

main().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
