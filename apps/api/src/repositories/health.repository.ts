import type { PrismaClient } from "../generated/prisma/client.js";

export async function pingDatabase(client: PrismaClient): Promise<void> {
  await client.$queryRaw`SELECT 1`;
}
