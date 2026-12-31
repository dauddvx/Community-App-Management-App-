import { randomUUID } from "node:crypto";
import { DEFAULT_ORGANIZATION } from "@cmp/contracts";
import { env } from "../config/env.js";
import { prisma, withOrganizationTransaction } from "../config/prisma.js";
import { PropertyType } from "../generated/prisma/client.js";

const localProperties = [
  {
    code: "LOCAL-RES-001",
    name: "Local test residence",
    propertyType: PropertyType.RESIDENTIAL
  },
  {
    code: "LOCAL-COM-001",
    name: "Local test commercial unit",
    propertyType: PropertyType.COMMERCIAL
  },
  {
    code: "LOCAL-MIX-001",
    name: "Local test mixed-use unit",
    propertyType: PropertyType.MIXED_USE
  }
] as const;

async function seedLocalRegistration(): Promise<void> {
  if (process.env.NODE_ENV !== "development" || env.NODE_ENV !== "development") {
    throw new Error("Local registration data can only be seeded in development.");
  }
  if (process.env.CMP_ENABLE_LOCAL_REGISTRATION_SEED !== "true") {
    throw new Error("Set CMP_ENABLE_LOCAL_REGISTRATION_SEED=true to seed local registration data.");
  }
  if (!prisma || !env.DATABASE_URL) {
    throw new Error("DATABASE_URL must be configured before seeding local registration data.");
  }

  const databaseHost = new URL(env.DATABASE_URL).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(databaseHost)) {
    throw new Error("Local registration data can only be seeded into a localhost database.");
  }

  const existingTenant = await prisma.tenantDirectory.findUnique({
    where: { slug: DEFAULT_ORGANIZATION.slug },
    select: { organizationId: true }
  });
  const organizationId = existingTenant?.organizationId ?? randomUUID();

  if (!existingTenant) {
    const tenants = await prisma.tenantDirectory.findMany({
      select: { organizationId: true }
    });
    for (const tenant of tenants) {
      const existingOrganization = await withOrganizationTransaction(tenant.organizationId, (transaction) =>
        transaction.organization.findFirst({
          where: { id: tenant.organizationId, deletedAt: null },
          select: { name: true }
        })
      );
      if (
        existingOrganization?.name.trim().toLocaleLowerCase("en-US") ===
        DEFAULT_ORGANIZATION.name.toLocaleLowerCase("en-US")
      ) {
        throw new Error("A community already uses the default name with a different slug; no data was changed.");
      }
    }
  }

  await withOrganizationTransaction(organizationId, async (transaction) => {
    const organization = await transaction.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true }
    });
    if (!organization) {
      if (existingTenant) {
        throw new Error("The default community directory entry has no active organization.");
      }
      await transaction.organization.create({
        data: {
          id: organizationId,
          name: DEFAULT_ORGANIZATION.name,
          slug: DEFAULT_ORGANIZATION.slug
        }
      });
    }

    const clientRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: "CLIENT" } },
      select: { id: true }
    });
    if (!clientRole) {
      throw new Error("Client role provisioning is missing; apply the local database migrations first.");
    }

    for (const property of localProperties) {
      const existingProperty = await transaction.property.findUnique({
        where: { organizationId_code: { organizationId, code: property.code } },
        select: { isActive: true, deletedAt: true }
      });
      if (existingProperty) {
        if (!existingProperty.isActive || existingProperty.deletedAt) {
          throw new Error(`Local sample property ${property.code} exists but is inactive; no data was overwritten.`);
        }
        continue;
      }
      await transaction.property.create({
        data: {
          organizationId,
          ...property,
          addressLine1: property.name,
          city: "Sargodha",
          countryCode: "PK"
        }
      });
    }
  });

  console.info(`Local community ${DEFAULT_ORGANIZATION.slug} is ready.`);
  console.info(`Registration property codes: ${localProperties.map(({ code }) => code).join(", ")}`);
}

try {
  await seedLocalRegistration();
} catch (error) {
  const message = error instanceof Error ? error.message : "Unexpected local registration seed failure.";
  console.error(`Local registration seed failed: ${message}`);
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
}
