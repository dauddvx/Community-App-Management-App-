import { healthResponseSchema } from "@cmp/contracts";

export const getApiHealth = async () => {
  const response = await fetch("/api/v1/health");

  if (!response.ok) {
    throw new Error(`API health request failed with status ${response.status}`);
  }

  return healthResponseSchema.parse(await response.json());
};
