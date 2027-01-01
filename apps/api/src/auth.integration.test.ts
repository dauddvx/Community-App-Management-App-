import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AssignmentStatus,
  ComplaintStatus,
  PropertyType,
  RoleCode,
  ViolationCategoryCode,
  UserStatus
} from "./generated/prisma/client.js";
import { app } from "./app.js";
import { withOrganizationTransaction } from "./config/prisma.js";
import { removeStoredComplaintImages } from "./services/complaint-attachments.service.js";

type SentEmail = { recipient: string; purpose: string; actionUrl: string };
const sentEmails = vi.hoisted(() => [] as SentEmail[]);
const testDefaultOrganization = vi.hoisted(() => ({
  name: "Auth integration fixture",
  slug: `auth-test-${Date.now()}-${Math.random().toString(36).slice(2)}`
}));

vi.mock("@cmp/contracts", async (importOriginal) => ({
  ...await importOriginal<typeof import("@cmp/contracts")>(),
  DEFAULT_ORGANIZATION: testDefaultOrganization
}));

vi.mock("./services/email.service.js", () => ({
  ensureEmailConfigured: vi.fn(),
  isEmailConfigured: vi.fn(() => false),
  sendActionEmail: vi.fn(async (recipient: string, purpose: string, actionUrl: string) => {
    sentEmails.push({ recipient, purpose, actionUrl });
  })
}));

const enabled = process.env.CMP_RUN_AUTH_INTEGRATION_TESTS === "true";
const origin = "http://localhost:5173";
const clientPassword = "Client-Initial-Pass-7!";
const adminPassword = "Admin-Initial-Pass-7!";
const managerPassword = "Manager-Initial-Pass-7!";
const workerPassword = "Worker-Initial-Pass-7!";
const fieldWorkerPassword = "Field-Worker-Initial-Pass-7!";
const employeePassword = "Invited-Employee-Password-8!";
const outsiderPassword = "Outsider-Pass-7!";
const samplePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS8sAAAAASUVORK5CYII=",
  "base64"
);

interface Fixture {
  organizationId: string;
  organizationSlug: string;
  adminUserId: string;
  managerUserId: string;
  clientUserId: string;
  staffUserId: string;
  fieldWorkerUserId: string;
  outsiderUserId: string;
  complaintId: string;
  assignmentId: string;
  accessiblePropertyId: string;
  inaccessiblePropertyId: string;
  foreignOrganizationId: string;
  foreignUserId: string;
}

let fixture: Fixture;
let adminSessionCookies: string[];
let managerSessionCookies: string[];

function sessionCookies(response: request.Response): string[] {
  const setCookies = response.headers["set-cookie"] as string[] | undefined;
  expect(setCookies).toBeDefined();
  expect(setCookies?.every((cookie) => /;\s*HttpOnly/i.test(cookie))).toBe(true);
  return (setCookies ?? []).map((cookie) => cookie.split(";", 1)[0] as string);
}

async function signIn(
  organizationSlug: string,
  email: string,
  password: string
): Promise<string[]> {
  const response = await request(app)
    .post("/api/auth/login")
    .set("Origin", origin)
    .send({ organizationSlug, email, password });
  expect(response.status).toBe(200);
  return sessionCookies(response);
}

async function createOrganization(organizationId: string, slug: string): Promise<{
  adminUserId: string;
  managerUserId: string;
  clientUserId: string;
  staffUserId: string;
  fieldWorkerUserId: string;
  outsiderUserId: string;
  complaintId: string;
  assignmentId: string;
  accessiblePropertyId: string;
  inaccessiblePropertyId: string;
}> {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.organization.create({
      data: { id: organizationId, name: "Auth integration fixture", slug }
    });
    const adminRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.ADMIN } }
    });
    const managerRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.MANAGER } }
    });
    const clientRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.CLIENT } }
    });
    const workerRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.WORKER } }
    });
    const fieldWorkerRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.FIELD_WORKER } }
    });
    if (!adminRole || !managerRole || !clientRole || !workerRole || !fieldWorkerRole) {
      throw new Error("Organization roles were not provisioned.");
    }
    await transaction.rolePermission.updateMany({
      where: { organizationId, roleId: adminRole.id },
      data: { granted: true }
    });
    const accessibleProperty = await transaction.property.create({
      data: {
        organizationId,
        code: "HOME-1",
        name: "Authorized home",
        propertyType: PropertyType.RESIDENTIAL,
        addressLine1: "1 Test Way",
        city: "Test City"
      }
    });
    const inaccessibleProperty = await transaction.property.create({
      data: {
        organizationId,
        code: "HOME-2",
        name: "Unassociated home",
        propertyType: PropertyType.RESIDENTIAL,
        addressLine1: "2 Test Way",
        city: "Test City"
      }
    });
    const [adminHash, managerHash, clientHash, workerHash, fieldWorkerHash, outsiderHash] = await Promise.all([
      bcrypt.hash(adminPassword, 4),
      bcrypt.hash(managerPassword, 4),
      bcrypt.hash(clientPassword, 4),
      bcrypt.hash(workerPassword, 4),
      bcrypt.hash(fieldWorkerPassword, 4),
      bcrypt.hash(outsiderPassword, 4)
    ]);
    const admin = await transaction.user.create({
      data: {
        organizationId, roleId: adminRole.id, email: "admin@example.test",
        displayName: "Fixture Admin", passwordHash: adminHash, status: UserStatus.ACTIVE
      }
    });
    const client = await transaction.user.create({
      data: {
        organizationId, roleId: clientRole.id, email: "client@example.test",
        displayName: "Fixture Client", passwordHash: clientHash, status: UserStatus.ACTIVE
      }
    });
    const manager = await transaction.user.create({
      data: {
        organizationId, roleId: managerRole.id, email: "manager@example.test",
        displayName: "Fixture Manager", passwordHash: managerHash, status: UserStatus.ACTIVE
      }
    });
    const staff = await transaction.user.create({
      data: {
        organizationId, roleId: workerRole.id, email: "worker@example.test",
        displayName: "Fixture Worker", passwordHash: workerHash, status: UserStatus.ACTIVE
      }
    });
    const fieldWorker = await transaction.user.create({
      data: {
        organizationId, roleId: fieldWorkerRole.id, email: "field-worker@example.test",
        displayName: "Fixture Field Worker", passwordHash: fieldWorkerHash, status: UserStatus.ACTIVE
      }
    });
    const outsider = await transaction.user.create({
      data: {
        organizationId, roleId: workerRole.id, email: "outsider@example.test",
        displayName: "Unassigned Staff", passwordHash: outsiderHash, status: UserStatus.ACTIVE
      }
    });
    const clientProfile = await transaction.clientProfile.create({
      data: { organizationId, userId: client.id, clientNumber: randomUUID() }
    });
    const staffProfile = await transaction.employeeProfile.create({
      data: { organizationId, userId: staff.id, employeeNumber: randomUUID() }
    });
    await transaction.employeeProfile.create({
      data: { organizationId, userId: manager.id, employeeNumber: randomUUID() }
    });
    await transaction.employeeProfile.create({
      data: { organizationId, userId: fieldWorker.id, employeeNumber: randomUUID() }
    });
    await transaction.employeeProfile.create({
      data: { organizationId, userId: outsider.id, employeeNumber: randomUUID() }
    });
    const clientProperty = await transaction.clientProperty.create({
      data: {
        organizationId,
        clientProfileId: clientProfile.id,
        propertyId: accessibleProperty.id,
        isPrimary: true
      }
    });
    const category = await transaction.complaintCategory.create({
      data: { organizationId, name: "Fixture category", slug: "fixture-category" }
    });
    const complaint = await transaction.complaint.create({
      data: {
        organizationId,
        reference: `CMP-2026-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
        clientPropertyId: clientProperty.id,
        categoryId: category.id,
        title: "Fixture complaint",
        description: "An integration-test complaint",
        status: ComplaintStatus.ASSIGNED
      }
    });
    const assignment = await transaction.taskAssignment.create({
      data: {
        organizationId,
        complaintId: complaint.id,
        employeeProfileId: staffProfile.id,
        assignedByUserId: admin.id,
        status: AssignmentStatus.ASSIGNED
      }
    });
    const violationCategory = await transaction.violationCategory.create({
      data: {
        organizationId,
        code: "PREMISES_POLICY",
        name: "Premises Policy"
      }
    });
    await transaction.violation.create({
      data: {
        organizationId,
        clientPropertyId: clientProperty.id,
        reportedByUserId: admin.id,
        category: ViolationCategoryCode.PREMISES_POLICY,
        categoryId: violationCategory.id,
        categorySnapshot: violationCategory.name,
        title: "Fixture violation",
        description: "An integration-test violation",
        locationDescription: "Main entrance",
        occurredAt: new Date()
      }
    });
    return {
      adminUserId: admin.id,
      managerUserId: manager.id,
      clientUserId: client.id,
      staffUserId: staff.id,
      fieldWorkerUserId: fieldWorker.id,
      outsiderUserId: outsider.id,
      complaintId: complaint.id,
      assignmentId: assignment.id,
      accessiblePropertyId: accessibleProperty.id,
      inaccessiblePropertyId: inaccessibleProperty.id
    };
  });
}

async function removeOrganization(organizationId: string): Promise<void> {
  const images = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.complaintAttachment.findMany({
      where: { organizationId },
      select: { storageKey: true }
    })
  );
  await removeStoredComplaintImages(images);
  await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.auditLog.deleteMany({ where: { organizationId } });
    await transaction.taskHistory.deleteMany({ where: { organizationId } });
    await transaction.complaintAttachment.deleteMany({ where: { organizationId } });
    await transaction.taskAssignment.deleteMany({ where: { organizationId } });
    await transaction.oneTimeToken.deleteMany({ where: { organizationId } });
    await transaction.refreshToken.deleteMany({ where: { organizationId } });
    await transaction.violation.deleteMany({ where: { organizationId } });
    await transaction.violationCategory.deleteMany({ where: { organizationId } });
    await transaction.complaint.deleteMany({ where: { organizationId } });
    await transaction.clientProperty.deleteMany({ where: { organizationId } });
    await transaction.clientProfile.deleteMany({ where: { organizationId } });
    await transaction.employeeProfile.deleteMany({ where: { organizationId } });
    await transaction.user.deleteMany({ where: { organizationId } });
    await transaction.complaintCategory.deleteMany({ where: { organizationId } });
    await transaction.property.deleteMany({ where: { organizationId } });
    await transaction.role.deleteMany({ where: { organizationId } });
    await transaction.organization.deleteMany({ where: { id: organizationId } });
  });
}

describe.skipIf(!enabled)("authentication and authorization integration", () => {
  beforeAll(async () => {
    const organizationId = randomUUID();
    const organizationSlug = testDefaultOrganization.slug;
    const foreignOrganizationId = randomUUID();
    const primary = await createOrganization(organizationId, organizationSlug);
    const foreignUserId = await withOrganizationTransaction(foreignOrganizationId, async (transaction) => {
      await transaction.organization.create({
        data: {
          id: foreignOrganizationId,
          name: "Foreign auth fixture",
          slug: `foreign-${randomUUID().slice(0, 8)}`
        }
      });
      const role = await transaction.role.findUnique({
        where: {
          organizationId_code: {
            organizationId: foreignOrganizationId,
            code: RoleCode.CLIENT
          }
        }
      });
      if (!role) throw new Error("Foreign organization client role was not provisioned.");
      const user = await transaction.user.create({
        data: {
          organizationId: foreignOrganizationId,
          roleId: role.id,
          email: "foreign@example.test",
          displayName: "Foreign Client",
          passwordHash: await bcrypt.hash("Foreign-password-9!", 4),
          status: UserStatus.ACTIVE
        }
      });
      return user.id;
    });
    fixture = {
      organizationId,
      organizationSlug,
      foreignOrganizationId,
      foreignUserId,
      ...primary
    };
  });

  afterAll(async () => {
    if (fixture) {
      await removeOrganization(fixture.organizationId);
      await removeOrganization(fixture.foreignOrganizationId);
    }
  });

  it("denies anonymous and wrong-role access and rejects untrusted origins", async () => {
    const anonymous = await request(app).get("/api/admin/dashboard");
    expect(anonymous.status).toBe(401);

    const untrustedOrigin = await request(app)
      .post("/api/auth/login")
      .set("Origin", "https://attacker.example")
      .send({ organizationSlug: fixture.organizationSlug, email: "client@example.test", password: clientPassword });
    expect(untrustedOrigin.status).toBe(403);

    const clientCookies = await signIn(fixture.organizationSlug, "client@example.test", clientPassword);
    const adminAttempt = await request(app).get("/api/admin/dashboard").set("Cookie", clientCookies);
    expect(adminAttempt.status).toBe(403);
    const staffAttempt = await request(app).get("/api/staff/tasks").set("Cookie", clientCookies);
    expect(staffAttempt.status).toBe(403);
  });

  it("authenticates manager, worker, and field-worker roles with their assigned access", async () => {
    const managerCookies = await signIn(fixture.organizationSlug, "manager@example.test", managerPassword);
    managerSessionCookies = managerCookies;
    const manager = await request(app).get("/api/auth/me").set("Cookie", managerCookies);
    expect(manager.body.user.role).toBe("MANAGER");
    expect((await request(app).get("/api/admin/dashboard").set("Cookie", managerCookies)).status).toBe(200);
    expect((await request(app).get("/api/admin/employees").set("Cookie", managerCookies)).status).toBe(200);
    expect((await request(app).get("/api/staff/tasks").set("Cookie", managerCookies)).status).toBe(403);

    const managerEscalation = await request(app)
      .post("/api/admin/employees")
      .set("Origin", origin)
      .set("Cookie", managerCookies)
      .send({
        role: "MANAGER",
        email: "another-manager@example.test",
        displayName: "Another Manager"
      });
    expect(managerEscalation.status).toBe(403);
      const managerAdminSuspension = await request(app)
        .patch(`/api/admin/users/${fixture.adminUserId}/status`)
        .set("Origin", origin)
        .set("Cookie", managerCookies)
        .send({ status: "SUSPENDED" });
      expect(managerAdminSuspension.status).toBe(403);

    const workerCookies = await signIn(fixture.organizationSlug, "worker@example.test", workerPassword);
    const worker = await request(app).get("/api/auth/me").set("Cookie", workerCookies);
    expect(worker.body.user.role).toBe("WORKER");
    expect((await request(app).get("/api/staff/tasks").set("Cookie", workerCookies)).status).toBe(200);

    const fieldWorkerCookies = await signIn(
      fixture.organizationSlug,
      "field-worker@example.test",
      fieldWorkerPassword
    );
    const fieldWorker = await request(app).get("/api/auth/me").set("Cookie", fieldWorkerCookies);
    expect(fieldWorker.body.user.role).toBe("FIELD_WORKER");
    expect((await request(app).get("/api/staff/tasks").set("Cookie", fieldWorkerCookies)).status).toBe(200);

    sentEmails.length = 0;
    const adminCookies = await signIn(fixture.organizationSlug, "admin@example.test", adminPassword);
    adminSessionCookies = adminCookies;
    for (const role of ["MANAGER", "WORKER", "FIELD_WORKER"] as const) {
      const invited = await request(app)
        .post("/api/admin/employees")
        .set("Origin", origin)
        .set("Cookie", adminCookies)
        .send({
          role,
          email: `invite-${role.toLowerCase()}@example.test`,
          displayName: `Invited ${role}`
        });
      expect(invited.status).toBe(201);
      expect(invited.body.data.user.role.code).toBe(role);
    }
    expect(sentEmails).toHaveLength(3);
  });

  it("restricts employee role controls and supports invitation revoke and resend", async () => {
    sentEmails.length = 0;
    const adminCookies = adminSessionCookies;
    const managerCookies = managerSessionCookies;
    const invited = await request(app)
      .post("/api/admin/employees")
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({
        role: "WORKER",
        email: "invitation-controls@example.test",
        displayName: "Invitation Controls"
      });
    expect(invited.status).toBe(201);
    const employeeId = invited.body.data.id as string;
    const oldToken = new URLSearchParams(new URL(sentEmails[0].actionUrl).hash.slice(1)).get("token");
    expect(oldToken).toBeTruthy();

    const managerRoleChange = await request(app)
      .patch(`/api/admin/employees/${employeeId}/role`)
      .set("Origin", origin)
      .set("Cookie", managerCookies)
      .send({ role: "MANAGER" });
    expect(managerRoleChange.status).toBe(403);
    const roleChange = await request(app)
      .patch(`/api/admin/employees/${employeeId}/role`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ role: "MANAGER" });
    expect(roleChange.status).toBe(200);

    const revoked = await request(app)
      .delete(`/api/admin/employees/${employeeId}/activation`)
      .set("Origin", origin)
      .set("Cookie", adminCookies);
    expect(revoked.status).toBe(200);
    expect(revoked.body.data.status).toBe("INVITATION_REVOKED");
    const rejectedOldToken = await request(app)
      .post("/api/auth/activate")
      .set("Origin", origin)
      .send({ organizationSlug: fixture.organizationSlug, token: oldToken, password: employeePassword });
    expect(rejectedOldToken.status).toBe(400);

    const resent = await request(app)
      .post(`/api/admin/employees/${employeeId}/activation`)
      .set("Origin", origin)
      .set("Cookie", adminCookies);
    expect(resent.status).toBe(202);
    expect(sentEmails).toHaveLength(2);
    const newToken = new URLSearchParams(new URL(sentEmails[1].actionUrl).hash.slice(1)).get("token");
    expect(newToken).toBeTruthy();
    expect(newToken).not.toBe(oldToken);
    const activated = await request(app)
      .post("/api/auth/activate")
      .set("Origin", origin)
      .send({ organizationSlug: fixture.organizationSlug, token: newToken, password: employeePassword });
    expect(activated.status).toBe(200);
  });

  it("limits client properties and staff tasks to their own authorized records", async () => {
    const clientCookies = await signIn(fixture.organizationSlug, "client@example.test", clientPassword);
    const properties = await request(app).get("/api/client/properties").set("Cookie", clientCookies);
    expect(properties.status).toBe(200);
    expect(properties.body.data).toHaveLength(1);
    expect(properties.body.data[0].property.id).toBe(fixture.accessiblePropertyId);
    expect(properties.body.data.some((item: { property: { id: string } }) =>
      item.property.id === fixture.inaccessiblePropertyId
    )).toBe(false);
    const complaints = await request(app).get("/api/client/complaints").set("Cookie", clientCookies);
    expect(complaints.status).toBe(200);
    expect(complaints.body.data.complaints).toHaveLength(1);
    const violations = await request(app).get("/api/client/violations").set("Cookie", clientCookies);
    expect(violations.status).toBe(200);
    expect(violations.body.data.violations).toHaveLength(1);

    const staffCookies = await signIn(fixture.organizationSlug, "worker@example.test", workerPassword);
    const tasks = await request(app).get("/api/staff/tasks").set("Cookie", staffCookies);
    expect(tasks.status).toBe(200);
    expect(tasks.body.data.tasks).toHaveLength(1);
    expect(tasks.body.data.tasks[0].complaint.id).toBe(fixture.complaintId);
    expect(tasks.body.data.pagination).toMatchObject({ page: 1, pageSize: 25, total: 1, totalPages: 1 });
    const outsiderCookies = await signIn(fixture.organizationSlug, "outsider@example.test", outsiderPassword);
    const outsiderTasks = await request(app).get("/api/staff/tasks").set("Cookie", outsiderCookies);
    expect(outsiderTasks.body.data.tasks).toHaveLength(0);
    const unauthorizedUpdate = await request(app)
      .patch(`/api/staff/tasks/${fixture.assignmentId}/status`)
      .set("Origin", origin)
      .set("Cookie", outsiderCookies)
      .send({ status: "ACCEPTED" });
    expect(unauthorizedUpdate.status).toBe(404);

    for (const status of ["ACCEPTED", "IN_PROGRESS"] as const) {
      const update = await request(app)
        .patch(`/api/staff/tasks/${fixture.assignmentId}/status`)
        .set("Origin", origin)
        .set("Cookie", staffCookies)
        .send({ status, note: `Recorded ${status.toLowerCase()}.` });
      expect(update.status).toBe(200);
    }
    for (const kind of ["BEFORE_MAINTENANCE", "AFTER_MAINTENANCE"] as const) {
      await request(app)
        .post(`/api/staff/tasks/${fixture.assignmentId}/attachments`)
        .set("Origin", origin)
        .set("Cookie", staffCookies)
        .field("kind", kind)
        .attach("images", samplePng, { filename: `${kind}.png`, contentType: "image/png" })
        .expect(201);
    }
    const completed = await request(app)
      .patch(`/api/staff/tasks/${fixture.assignmentId}/status`)
      .set("Origin", origin)
      .set("Cookie", staffCookies)
      .send({ status: "COMPLETED", note: "Recorded the completed maintenance work." });
    expect(completed.status).toBe(200);
    const history = await request(app)
      .get(`/api/staff/tasks/${fixture.complaintId}/history`)
      .set("Cookie", staffCookies);
    expect(history.status).toBe(200);
    expect(history.body.data).toHaveLength(3);
  });

  it("blocks cross-tenant account access and verifies resolved complaints only as an admin", async () => {
    const adminCookies = await signIn(fixture.organizationSlug, "admin@example.test", adminPassword);
    const foreignUserResponse = await request(app)
      .patch(`/api/admin/users/${fixture.foreignUserId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "SUSPENDED" });
    expect(foreignUserResponse.status).toBe(404);

    const selfSuspension = await request(app)
      .patch(`/api/admin/users/${fixture.adminUserId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "SUSPENDED" });
    expect(selfSuspension.status).toBe(409);

    const verified = await request(app)
      .post(`/api/admin/complaints/${fixture.complaintId}/verify`)
      .set("Origin", origin)
      .set("Cookie", adminCookies);
    expect(verified.status).toBe(200);
    expect(verified.body.data.status).toBe("VERIFIED");
  });

  it("registers clients without allowing role escalation and rotates refresh tokens", async () => {
    sentEmails.length = 0;
    const clientPassword = "Client-Chosen-Password-8!";
    const ignoredRegistrationPassword = "Ignored-Registration-Password-9!";
    const registration = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({
        email: "new-client@example.test",
        password: ignoredRegistrationPassword,
        displayName: "New Client",
        phone: "+15550000000",
        propertyType: PropertyType.RESIDENTIAL,
        propertyCode: "HOME-1",
        role: "ADMIN",
        organizationId: fixture.foreignOrganizationId
      });
    expect(registration.status).toBe(202);
    expect(registration.body).not.toHaveProperty("accessToken");
    const localActivationPreview = process.env.NODE_ENV === "development";
    expect(sentEmails).toHaveLength(localActivationPreview ? 0 : 1);
    let activationUrl: string;
    if (localActivationPreview) {
      expect(registration.body.developmentActivationUrl).toEqual(expect.any(String));
      expect(registration.body.message).toContain("No email was sent");
      activationUrl = registration.body.developmentActivationUrl as string;
    } else {
      expect(registration.body.developmentActivationUrl).toBeUndefined();
      activationUrl = sentEmails[0].actionUrl;
    }
    const activationToken = new URLSearchParams(new URL(activationUrl).hash.slice(1)).get("token");
    expect(activationToken).toBeTruthy();

    const unactivatedLogin = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        email: "new-client@example.test",
        password: clientPassword
      });
    expect(unactivatedLogin.status).toBe(401);

    const missingPassword = await request(app)
      .post("/api/auth/activate")
      .set("Origin", origin)
      .send({ organizationSlug: fixture.organizationSlug, token: activationToken });
    expect(missingPassword.status).toBe(400);
    expect(missingPassword.body.error.code).toBe("ACTIVATION_PASSWORD_REQUIRED");

    const activation = await request(app)
      .post("/api/auth/activate")
      .set("Origin", origin)
      .send({ organizationSlug: fixture.organizationSlug, token: activationToken, password: clientPassword });
    expect(activation.status).toBe(200);
    const sentEmailCount = sentEmails.length;
    const duplicateRegistration = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({
        email: "new-client@example.test",
        displayName: "Duplicate Client",
        phone: "+15550000001",
        propertyType: PropertyType.RESIDENTIAL,
        propertyCode: "HOME-1"
      });
    expect(duplicateRegistration.status).toBe(202);
    expect(duplicateRegistration.body.developmentActivationUrl).toBeUndefined();
    expect(sentEmails).toHaveLength(sentEmailCount);
    const registeredAccountCount = await withOrganizationTransaction(
      fixture.organizationId,
      (transaction) => transaction.user.count({
        where: { organizationId: fixture.organizationId, email: "new-client@example.test" }
      })
    );
    expect(registeredAccountCount).toBe(1);

    const reusedActivation = await request(app)
      .post("/api/auth/activate")
      .set("Origin", origin)
      .send({ organizationSlug: fixture.organizationSlug, token: activationToken, password: clientPassword });
    expect(reusedActivation.status).toBe(400);

    const ignoredRegistrationPasswordLogin = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        email: "new-client@example.test",
        password: ignoredRegistrationPassword
      });
    expect(ignoredRegistrationPasswordLogin.status).toBe(401);

    const login = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        email: "new-client@example.test",
        password: clientPassword
      });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe("CLIENT");
    expect(login.body.user.organizationId).toBe(fixture.organizationId);
    expect(login.body).not.toHaveProperty("accessToken");
    expect(login.body).not.toHaveProperty("refreshToken");
    const originalCookies = sessionCookies(login);

    const rotated = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", origin)
      .set("Cookie", originalCookies);
    expect(rotated.status).toBe(204);
    const rotatedCookies = sessionCookies(rotated);
    const replay = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", origin)
      .set("Cookie", originalCookies);
    expect(replay.status).toBe(401);
    const revokedFamily = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", origin)
      .set("Cookie", rotatedCookies);
    expect(revokedFamily.status).toBe(401);

    const logoutCookies = await signIn(
      fixture.organizationSlug,
      "new-client@example.test",
      clientPassword
    );
    const logout = await request(app)
      .post("/api/auth/logout")
      .set("Origin", origin)
      .set("Cookie", logoutCookies);
    expect(logout.status).toBe(204);
    const afterLogout = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", origin)
      .set("Cookie", logoutCookies);
    expect(afterLogout.status).toBe(401);
    const afterLogoutAccess = await request(app)
      .get("/api/client/properties")
      .set("Cookie", logoutCookies);
    expect(afterLogoutAccess.status).toBe(401);
  });

  it("resets passwords with single-use tokens and revokes existing sessions", async () => {
    sentEmails.length = 0;
    const clientCookies = await signIn(fixture.organizationSlug, "client@example.test", clientPassword);
    const existingAccount = await request(app)
      .post("/api/auth/password/forgot")
      .set("Origin", origin)
      .send({ organizationSlug: fixture.organizationSlug, email: "client@example.test" });
    const unknownAccount = await request(app)
      .post("/api/auth/password/forgot")
      .set("Origin", origin)
      .send({ organizationSlug: fixture.organizationSlug, email: "missing@example.test" });
    expect(existingAccount.status).toBe(202);
    expect(unknownAccount.status).toBe(existingAccount.status);
    expect(unknownAccount.body).toEqual(existingAccount.body);
    expect(sentEmails).toHaveLength(1);

    const resetToken = new URLSearchParams(new URL(sentEmails[0].actionUrl).hash.slice(1)).get("token");
    const reset = await request(app)
      .post("/api/auth/password/reset")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        token: resetToken,
        password: "Client-Updated-Password-9!"
      });
    expect(reset.status).toBe(200);
    expect(reset.body).not.toHaveProperty("token");
    const reusedToken = await request(app)
      .post("/api/auth/password/reset")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        token: resetToken,
        password: "Another-Updated-Password-9!"
      });
    expect(reusedToken.status).toBe(400);

    const staleRefresh = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", origin)
      .set("Cookie", clientCookies);
    expect(staleRefresh.status).toBe(401);
    const staleAccess = await request(app)
      .get("/api/client/properties")
      .set("Cookie", clientCookies);
    expect(staleAccess.status).toBe(401);
    const oldPassword = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        email: "client@example.test",
        password: clientPassword
      });
    expect(oldPassword.status).toBe(401);
    const newPassword = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        email: "client@example.test",
        password: "Client-Updated-Password-9!"
      });
    expect(newPassword.status).toBe(200);
  });

  it("invalidates old access and refresh sessions when an account is suspended", async () => {
    const adminCookies = await signIn(fixture.organizationSlug, "admin@example.test", adminPassword);
    const clientCookies = await signIn(
      fixture.organizationSlug,
      "client@example.test",
      "Client-Updated-Password-9!"
    );
    const suspended = await request(app)
      .patch(`/api/admin/users/${fixture.clientUserId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "SUSPENDED" });
    expect(suspended.status).toBe(200);

    const blockedAccess = await request(app)
      .get("/api/client/properties")
      .set("Cookie", clientCookies);
    expect(blockedAccess.status).toBe(401);
    const blockedRefresh = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", origin)
      .set("Cookie", clientCookies);
    expect(blockedRefresh.status).toBe(401);

    const reactivated = await request(app)
      .patch(`/api/admin/users/${fixture.clientUserId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "ACTIVE" });
    expect(reactivated.status).toBe(200);
    const oldAccessAfterReactivation = await request(app)
      .get("/api/client/properties")
      .set("Cookie", clientCookies);
    expect(oldAccessAfterReactivation.status).toBe(401);
  });

  it("supports username login and verified administrator account changes", async () => {
    const adminCookies = adminSessionCookies;
    const profile = await request(app)
      .patch("/api/auth/me/profile")
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ displayName: "Updated Fixture Admin", username: "fixture-admin", phone: "+15550000001" });
    expect(profile.status).toBe(200);
    expect(profile.body.user.username).toBe("fixture-admin");

    const passwordChange = await request(app)
      .post("/api/auth/me/password")
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ currentPassword: adminPassword, newPassword: "Admin-Updated-Password-8!" });
    expect(passwordChange.status).toBe(204);

    const currentAdminCookies = await signIn(
      fixture.organizationSlug,
      "fixture-admin",
      "Admin-Updated-Password-8!"
    );

    sentEmails.length = 0;
    const requestedEmail = await request(app)
      .post("/api/auth/me/email")
      .set("Origin", origin)
      .set("Cookie", currentAdminCookies)
      .send({ email: "updated-admin@example.test", currentPassword: "Admin-Updated-Password-8!" });
    expect(requestedEmail.status).toBe(202);
    expect(sentEmails).toHaveLength(1);
    const verificationData = new URLSearchParams(new URL(sentEmails[0].actionUrl).hash.slice(1));
    const verified = await request(app)
      .post("/api/auth/email/verify")
      .set("Origin", origin)
      .send({
        organizationSlug: verificationData.get("organizationSlug"),
        token: verificationData.get("token")
      });
    expect(verified.status).toBe(200);
    const reusedToken = await request(app)
      .post("/api/auth/email/verify")
      .set("Origin", origin)
      .send({
        organizationSlug: verificationData.get("organizationSlug"),
        token: verificationData.get("token")
      });
    expect(reusedToken.status).toBe(400);
      expect((await request(app).get("/api/auth/me").set("Cookie", currentAdminCookies)).status).toBe(401);

    const updatedLogin = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        email: "updated-admin@example.test",
        password: "Admin-Updated-Password-8!"
      });
    expect(updatedLogin.status).toBe(200);
  });
});
