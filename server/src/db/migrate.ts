import { db } from "./kysely.js";
import { migrateToLatest } from "./migrator.js";

migrateToLatest(db)
  .then(() => db.destroy())
  .then(() => {
    console.log("migrations complete");
    process.exit(0);
  })
  .catch(async (err) => {
    console.error(err);
    await db.destroy();
    process.exit(1);
  });
