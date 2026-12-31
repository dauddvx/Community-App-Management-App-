import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { z } from "zod";
import { DEFAULT_ORGANIZATION } from "@cmp/contracts";
import { env } from "../config/env.js";
import { prisma, withOrganizationTransaction } from "../config/prisma.js";
import { RoleCode, UserStatus } from "../generated/prisma/client.js";

const bootstrapInputSchema = z.object({
  SUPER_ADMIN_USERNAME: z.string().trim().min(3).max(80)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
    .transform((value) => value.toLowerCase()),
  SUPER_ADMIN_EMAIL: z.string().trim().email().max(320)
    .transform((value) => value.toLowerCase()),
  SUPER_ADMIN_NAME: z.string().trim().min(1).max(160),
  SUPER_ADMIN_INITIAL_PASSWORD: z.string().min(12).refine(
    (value) => Buffer.byteLength(value, "utf8") <= 72
  )
});

async function findConfiguredOrganizationId(): Promise<string | undefined> {
  if (!prisma) throw new Error("DATABASE_URL must be configured before bootstrapping an Admin.");
  const configuredTenant = await prisma.tenantDirectory.findUnique({
    where: { slug: DEFAULT_ORGANIZATION.slug },
    select: { organizationId: true }
  });
  if (configuredTenant) return configuredTenant.organizationId;

  const tenants = await prisma.tenantDirectory.findMany({
    select: { organizationId: true }
  });
  const matches: string[] = [];
  for (const tenant of tenants) {
    const organization = await withOrganizationTransaction(tenant.organizationId, (transaction) =>
      transaction.organization.findFirst({
        where: { id: tenant.organizationId, deletedAt: null },
        select: { name: true }
      })
    );
    if (
      organization?.name.trim().toLocaleLowerCase("en-US") ===
      DEFAULT_ORGANIZATION.name.toLocaleLowerCase("en-US")
    ) {
      matches.push(tenant.organizationId);
    }
  }
  if (matches.length > 1) {
    throw new Error("Multiple active organizations match the configured name; resolve them before bootstrapping.");
  }
  return matches[0];
}

async function bootstrapAdmin(): Promise<void> {
  if (process.env.CMP_ENABLE_SUPER_ADMIN_BOOTSTRAP !== "true") {
    throw new Error("Set CMP_ENABLE_SUPER_ADMIN_BOOTSTRAP=true for this one-time operation.");
  }
  if (env.NODE_ENV === "test") {
    throw new Error("The original Super Admin bootstrap cannot run in the test environment.");
  }
  if (!prisma) {
    throw new Error("DATABASE_URL must be configured before bootstrapping an Admin.");
  }

  const initialOrganizationId = await findConfiguredOrganizationId() ?? randomUUID();

  const created = await withOrganizationTransaction(initialOrganizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT true AS locked
      FROM (SELECT pg_advisory_xact_lock(918273645::bigint)) AS bootstrap_lock
    `;

    const configuredTenant = await transaction.tenantDirectory.findUnique({
      where: { slug: DEFAULT_ORGANIZATION.slug },
      select: { organizationId: true }
    });
    const organizationId = configuredTenant?.organizationId ?? initialOrganizationId;

    const tenants = await transaction.tenantDirectory.findMany({
      select: { organizationId: true }
    });
    for (const tenant of tenants) {
      await transaction.$queryRaw`
        SELECT set_config('app.current_organization_id', ${tenant.organizationId}, true)
      `;
      const existingOriginal = await transaction.user.findFirst({
        where: { organizationId: tenant.organizationId, isOriginalSuperAdmin: true },
        select: { id: true }
      });
      if (existingOriginal) return false;
    }

    const parsed = bootstrapInputSchema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error("Set SUPER_ADMIN_NAME, SUPER_ADMIN_USERNAME, SUPER_ADMIN_EMAIL, and a 12-72 byte SUPER_ADMIN_INITIAL_PASSWORD.");
    }
    const input = parsed.data;
    const passwordHash = await bcrypt.hash(input.SUPER_ADMIN_INITIAL_PASSWORD, 12);

    await transaction.$queryRaw`
      SELECT set_config('app.current_organization_id', ${organizationId}, true)
    `;
    const organization = await transaction.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true }
    });
    if (!organization) {
      await transaction.organization.create({
        data: {
          id: organizationId,
          name: DEFAULT_ORGANIZATION.name,
          slug: DEFAULT_ORGANIZATION.slug
        }
      });
    }

    const existingIdentity = await transaction.user.findFirst({
      where: {
        organizationId,
        OR: [
          { email: input.SUPER_ADMIN_EMAIL },
          { pendingEmail: input.SUPER_ADMIN_EMAIL },
          { username: input.SUPER_ADMIN_USERNAME }
        ]
      },
      select: { id: true }
    });
    if (existingIdentity) {
      throw new Error("The configured Admin email or username is already in use; no account was changed.");
    }

    const adminRole = await transaction.role.findUnique({
      where: {
        organizationId_code: {
          organizationId,
          code: RoleCode.ADMIN
        }
      },
      select: { id: true }
    });
    if (!adminRole) {
      throw new Error("Administrator role provisioning is missing for this organization.");
    }

    const user = await transaction.user.create({
      data: {
        organizationId,
        roleId: adminRole.id,
        email: input.SUPER_ADMIN_EMAIL,
        username: input.SUPER_ADMIN_USERNAME,
        displayName: input.SUPER_ADMIN_NAME,
        passwordHash,
        isOriginalSuperAdmin: true,
        status: UserStatus.ACTIVE
      },
      select: { id: true }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: user.id,
        action: "SUPER_ADMIN_BOOTSTRAPPED",
        entityType: "USER",
        entityId: user.id,
        changes: {
          role: RoleCode.ADMIN,
          username: input.SUPER_ADMIN_USERNAME
        }
      }
    });
    return true;
  });

  console.info(created
    ? `Created the original Super Admin for ${DEFAULT_ORGANIZATION.name}.`
    : "The original Super Admin already exists. No account or organization data was changed.");
}

try {
  await bootstrapAdmin();
} catch (error) {
  const message = error instanceof Error ? error.message : "Unexpected bootstrap failure.";
  console.error(`Admin bootstrap failed: ${message}`);
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
}
