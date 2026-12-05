import { defineConfig } from "prisma/config";

// Prisma stops reading .env on its own once a config file exists, so load it here
// (Node 20.12+). A missing file is fine: CI and servers set the variables directly.
try {
  process.loadEnvFile();
} catch {
  /* no .env file */
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    seed: 'ts-node --compiler-options {"module":"CommonJS"} prisma/seed.ts',
  },
});
