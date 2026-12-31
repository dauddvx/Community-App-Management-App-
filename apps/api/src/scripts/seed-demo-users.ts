import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { z } from "zod";
import {
  PropertyType,
  RoleCode,
  UserStatus
} from "../generated/prisma/client.js";
import { env } from "../config/env.js";
import { prisma, withOrganizationTransaction } from "../config/prisma.js";

const demoOrganization = {
  slug: "cmp-demo",
  name: "CMP Demo Community"
};

const accountDefinitions = [
  { role: RoleCode.CLIENT, email: "client.one@cmp-demo.test", displayName: "Demo Client One", propertyCode: "DEMO-UNIT-101" },
  { role: RoleCode.CLIENT, email: "client.two@cmp-demo.test", displayName: "Demo Client Two", propertyCode: "DEMO-UNIT-102" },
  { role: RoleCode.CLIENT, email: "client.three@cmp-demo.test", displayName: "Demo Client Three", propertyCode: "DEMO-UNIT-103" },
  {
    role: RoleCode.MANAGER,
    email: "manager.operations@cmp-demo.test",
    displayName: "Demo Operations Manager",
    jobTitle: "Community Operations Manager",
    department: "Community Operations"
  },
  {
    role: RoleCode.MANAGER,
    email: "manager.resident@cmp-demo.test",
    displayName: "Demo Resident Services Manager",
    jobTitle: "Resident Services Manager",
    department: "Resident Services"
  },
  {
    role: RoleCode.WORKER,
    email: "worker.electrical@cmp-demo.test",
    displayName: "Demo Electrical Technician",
    jobTitle: "Electrical Technician",
    department: "Electrical"
  },
  {
    role: RoleCode.WORKER,
    email: "worker.plumbing@cmp-demo.test",
    displayName: "Demo Plumbing Technician",
    jobTitle: "Plumbing Technician",
    department: "Plumbing"
  },
  {
    role: RoleCode.WORKER,
    email: "worker.hvac@cmp-demo.test",
    displayName: "Demo HVAC Technician",
    jobTitle: "HVAC Technician",
    department: "Heating and Cooling"
  },
  {
    role: RoleCode.WORKER,
    email: "worker.lift@cmp-demo.test",
    displayName: "Demo Lift Technician",
    jobTitle: "Lift and Elevator Technician",
    department: "Lifts and Elevators"
  },
  {
    role: RoleCode.WORKER,
    email: "worker.general@cmp-demo.test",
    displayName: "Demo General Maintenance Technician",
    jobTitle: "General Maintenance Technician",
    department: "Common Areas"
  },
  {
    role: RoleCode.FIELD_WORKER,
    email: "fieldworker.patrol@cmp-demo.test",
    displayName: "Demo Premises Patrol Officer",
    jobTitle: "Premises Violation Patrol Officer",
    department: "Premises Compliance"
  },
  {
    role: RoleCode.FIELD_WORKER,
    email: "fieldworker.compliance@cmp-demo.test",
    displayName: "Demo Compliance Inspector",
    jobTitle: "Waste and Common-Area Compliance Inspector",
    department: "Premises Compliance"
  }
] as const;

async function seedDemoUsers(): Promise<void> {
  if (process.env.NODE_ENV !== "development" || env.NODE_ENV !== "development") {
    throw new Error("Demo users can only be created when NODE_ENV is explicitly development.");
  }
  if (process.env.CMP_ENABLE_DEMO_USERS !== "true") {
    throw new Error("Set CMP_ENABLE_DEMO_USERS=true in your private local environment to continue.");
  }
  if (!prisma) {
    throw new Error("DATABASE_URL must be configured before creating demo users.");
  }
  const demoPassword = z.string().min(12).refine(
    (value) => Buffer.byteLength(value, "utf8") <= 72
  ).safeParse(process.env.DEMO_INITIAL_PASSWORD);
  if (!demoPassword.success) {
    throw new Error("Set a private 12-72 byte DEMO_INITIAL_PASSWORD before seeding demo users.");
  }

  const existingOrganization = await prisma.tenantDirectory.findUnique({
    where: { slug: demoOrganization.slug },
    select: { organizationId: true }
  });
  if (existingOrganization) {
    throw new Error(
      `The "${demoOrganization.slug}" organization already exists. Demo seeding stopped to avoid overwriting existing accounts.`
    );
  }

  const passwordHash = await bcrypt.hash(demoPassword.data, 12);
  const hashedCredentials = accountDefinitions.map((account) => ({ ...account, passwordHash }));
  const organizationId = randomUUID();

  await withOrganizationTransaction(organizationId, async (transaction) => {
    const organization = await transaction.organization.create({
      data: { id: organizationId, ...demoOrganization },
      select: { id: true }
    });
    const roles = await transaction.role.findMany({
      where: { organizationId: organization.id },
      select: { id: true, code: true }
    });
    const roleIds = new Map(roles.map((role) => [role.code, role.id]));

    for (const roleCode of Object.values(RoleCode)) {
      if (!roleIds.has(roleCode)) {
        throw new Error(`The ${roleCode} role was not provisioned for the demo organization.`);
      }
    }

    const properties = await Promise.all([101, 102, 103].map((unit) =>
      transaction.property.create({
        data: {
          organizationId: organization.id,
          code: `DEMO-UNIT-${unit}`,
          name: `Demo residence ${unit}`,
          propertyType: PropertyType.RESIDENTIAL,
          addressLine1: `${unit} Community Way`,
          city: "Demo City"
        },
        select: { id: true, code: true }
      })
    ));
    const propertiesByCode = new Map(properties.map((property) => [property.code, property.id]));
    let clientIndex = 0;
    let employeeIndex = 0;

    for (const account of hashedCredentials) {
      const roleId = roleIds.get(account.role);
      if (!roleId) throw new Error(`The ${account.role} role is unavailable.`);
      const user = await transaction.user.create({
        data: {
          organizationId: organization.id,
          roleId,
          email: account.email,
          displayName: account.displayName,
          passwordHash: account.passwordHash,
          status: UserStatus.ACTIVE
        },
        select: { id: true }
      });

      if (account.role === RoleCode.CLIENT) {
        const clientProfile = await transaction.clientProfile.create({
          data: {
            organizationId: organization.id,
            userId: user.id,
            clientNumber: `DEMO-CLIENT-${++clientIndex}`
          },
          select: { id: true }
        });
        const propertyId = propertiesByCode.get(account.propertyCode);
        if (!propertyId) throw new Error(`Property ${account.propertyCode} was not created.`);
        await transaction.clientProperty.create({
          data: {
            organizationId: organization.id,
            clientProfileId: clientProfile.id,
            propertyId,
            isPrimary: true
          }
        });
      } else {
        await transaction.employeeProfile.create({
          data: {
            organizationId: organization.id,
            userId: user.id,
            employeeNumber: `DEMO-EMP-${++employeeIndex}`,
            jobTitle: account.jobTitle,
            department: account.department
          }
        });
      }
    }
  });

  console.info(`Demo organization and ${hashedCredentials.length} non-Admin accounts created. Use organization slug cmp-demo.`);
  console.info("Demo passwords are not printed or stored as plain text.");
}

try {
  await seedDemoUsers();
} catch (error) {
  const message = error instanceof Error ? error.message : "Unexpected demo-user seed failure.";
  console.error(`Demo-user seed failed: ${message}`);
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
}
