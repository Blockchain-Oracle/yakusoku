import { defineConfig } from "drizzle-kit";

// One schema and one migrations folder for both drivers (PGlite locally, Postgres hosted).
export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
});
