import type { Migration } from "kysely/migration";
import * as m0001 from "./0001_init.js";
import * as m0002 from "./0002_postgis.js";

// A static registry resolves identically under tsx (dev), vitest (tests), and
// compiled node (prod). FileMigrationProvider's runtime dynamic import of `.ts`
// files is fragile across those three and is intentionally avoided.
export const migrations: Record<string, Migration> = {
  "0001_init": m0001,
  "0002_postgis": m0002,
};
