import { z } from "zod";

export const DEFAULT_ORGANIZATION = {
  name: "Sargodha Enclave",
  slug: "sargodha-enclave"
} as const;

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("cmp-api"),
  timestamp: z.string().datetime()
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
