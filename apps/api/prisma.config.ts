import { config } from "dotenv";
import { defineConfig, env } from "prisma/config";

const inheritedEnvironment = new Map(Object.entries(process.env));
config();
if (process.env.CMP_API_ENV_FILE) {
  const privateEnv = config({ path: process.env.CMP_API_ENV_FILE, override: true });
  if (privateEnv.error) {
    throw new Error(`Unable to load CMP_API_ENV_FILE: ${privateEnv.error.message}`);
  }
  for (const [key, value] of inheritedEnvironment) {
    process.env[key] = value;
  }
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations"
  },
  datasource: {
    url: env("MIGRATION_DATABASE_URL")
  }
});
