import { healthResponseSchema } from "@cmp/contracts";
import { apiBaseUrl } from "./cmp-api.js";

export async function getApiHealth() {
  const response = await fetch(`${apiBaseUrl}/health`);

  if (!response.ok) {
    throw new Error(`API health request failed with status ${response.status}`);
  }

  return healthResponseSchema.parse(await response.json());
}
