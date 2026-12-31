import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const emailMocks = vi.hoisted(() => ({
  ensureEmailConfigured: vi.fn<() => void>(),
  isEmailConfigured: vi.fn<() => boolean>(() => false),
  sendActionEmail: vi.fn<
    (recipient: string, purpose: "activate your account" | "reset your password", actionUrl: string) => Promise<void>
  >().mockResolvedValue(undefined)
}));

vi.mock("./services/email.service.js", () => emailMocks);

import {
  AssignmentStatus,
  ComplaintStatus,
  PropertyType,
  RoleCode,
  UserStatus
} from "./generated/prisma/client.js";
import { app } from "./app.js";
import { withOrganizationTransaction } from "./config/prisma.js";
import { removeStoredComplaintImages } from "./services/complaint-attachments.service.js";
import { removePrivateImages } from "./services/private-image-storage.service.js";

const enabled = process.env.CMP_RUN_AUTH_INTEGRATION_TESTS === "true";
const origin = "http://localhost:5173";
const adminPassword = "Management-Admin-Password-9!";
const clientPassword = "Management-Client-Password-9!";
const otherClientPassword = "Management-Other-Client-9!";
const employeePassword = "Management-Employee-Password-9!";
const fieldWorkerPassword = "Management-Field-Worker-Password-9!";
const samplePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS8sAAAAASUVORK5CYII=",
  "base64"
);

interface Fixture {
  organizationId: string;
  organizationSlug: string;
  propertyId: string;
  clientPropertyId: string;
  otherClientPropertyId: string;
  complaintId: string;
  adminEmail: string;
  clientEmail: string;
  otherClientEmail: string;
  adminCookies: string[];
  clientCookies: string[];
  otherClientCookies: string[];
  firstEmployee: { id: string; email: string };
  secondEmployee: { id: string; email: string };
  firstEmployeeCookies: string[];
  secondEmployeeCookies: string[];
  fieldWorker: { id: string; email: string };
  fieldWorkerCookies: string[];
  assignmentId: string;
  violationId: string;
}

let fixture: Fixture;

function sessionCookies(response: request.Response): string[] {
  const setCookies = response.headers["set-cookie"] as string[] | undefined;
  expect(setCookies).toBeDefined();
  return (setCookies ?? []).map((cookie) => cookie.split(";", 1)[0] as string);
}

async function login(organizationSlug: string, email: string, password: string): Promise<string[]> {
  const response = await request(app)
    .post("/api/auth/login")
    .set("Origin", origin)
    .send({ organizationSlug, email, password });
  expect(response.status).toBe(200);
  return sessionCookies(response);
}

async function activateEmployee(
  email: string,
  adminCookies: string[],
  role?: "ADMIN" | "MANAGER" | "WORKER" | "FIELD_WORKER"
): Promise<string[]> {
  emailMocks.sendActionEmail.mockClear();
  const invitation = await request(app)
    .post("/api/admin/employees")
    .set("Cookie", adminCookies)
    .set("Origin", origin)
    .send({
      displayName: `Technician ${email.split("@")[0]}`,
      email,
      ...(role ? { role } : {}),
      jobTitle: "Maintenance technician",
      department: "Facilities"
    });
  expect(invitation.status).toBe(201);
  const activationUrl = emailMocks.sendActionEmail.mock.calls.at(-1)?.[2];
  expect(activationUrl).toBeTruthy();
  const activation = new URL(activationUrl as string);
  const activationData = new URLSearchParams(activation.hash.slice(1));
  const activationInput = {
    organizationSlug: activationData.get("organizationSlug"),
    token: activationData.get("token")
  };
  const missingPassword = await request(app)
    .post("/api/auth/activate")
    .set("Origin", origin)
    .send(activationInput);
  expect(missingPassword.status).toBe(400);
  expect(missingPassword.body.error.code).toBe("ACTIVATION_PASSWORD_REQUIRED");
  const activationResponse = await request(app)
    .post("/api/auth/activate")
    .set("Origin", origin)
    .send({ ...activationInput, password: employeePassword });
  expect(activationResponse.status).toBe(200);
  return sessionCookies(await request(app)
    .post("/api/auth/login")
    .set("Origin", origin)
    .send({
      organizationSlug: fixture.organizationSlug,
      email,
      password: employeePassword
    }));
}

async function createFixture(): Promise<Omit<Fixture,
  "adminCookies" | "clientCookies" | "otherClientCookies" |
  "firstEmployee" | "secondEmployee" | "firstEmployeeCookies" |
  "secondEmployeeCookies" | "fieldWorker" | "fieldWorkerCookies" | "assignmentId" | "violationId"
>> {
  const organizationId = randomUUID();
  const organizationSlug = `management-${randomUUID().slice(0, 8)}`;
  const adminEmail = `admin-${randomUUID().slice(0, 8)}@example.test`;
  const clientEmail = `client-${randomUUID().slice(0, 8)}@example.test`;
  const otherClientEmail = `other-${randomUUID().slice(0, 8)}@example.test`;
  const [adminHash, clientHash, otherClientHash] = await Promise.all([
    bcrypt.hash(adminPassword, 4),
    bcrypt.hash(clientPassword, 4),
    bcrypt.hash(otherClientPassword, 4)
  ]);
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.organization.create({
      data: { id: organizationId, name: "Management integration fixture", slug: organizationSlug }
    });
    const adminRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.ADMIN } }
    });
    const clientRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.CLIENT } }
    });
    if (!adminRole || !clientRole) throw new Error("Management fixture roles were not provisioned.");
    const defaultAdminGrants = await transaction.rolePermission.findMany({
      where: { organizationId, roleId: adminRole.id, granted: true },
      select: { permission: { select: { module: true, action: true } } }
    });
    expect(defaultAdminGrants.map(({ permission }) => `${permission.module}:${permission.action}`).sort())
      .toEqual(["DASHBOARD:VIEW"]);
    await transaction.rolePermission.updateMany({
      where: { organizationId, roleId: adminRole.id },
      data: { granted: true }
    });
    const property = await transaction.property.create({
      data: {
        organizationId,
        code: "MGT-UNIT-1",
        name: "Harbor House",
        propertyType: PropertyType.RESIDENTIAL,
        addressLine1: "84 Harbor Street",
        city: "Testville"
      }
    });
    const admin = await transaction.user.create({
      data: {
        organizationId,
        roleId: adminRole.id,
        email: adminEmail,
        displayName: "Management Admin",
        passwordHash: adminHash,
        status: UserStatus.ACTIVE
      }
    });
    const client = await transaction.user.create({
      data: {
        organizationId,
        roleId: clientRole.id,
        email: clientEmail,
        displayName: "Management Client",
        passwordHash: clientHash,
        status: UserStatus.ACTIVE
      }
    });
    const otherClient = await transaction.user.create({
      data: {
        organizationId,
        roleId: clientRole.id,
        email: otherClientEmail,
        displayName: "Other Management Client",
        passwordHash: otherClientHash,
        status: UserStatus.ACTIVE
      }
    });
    const clientProfile = await transaction.clientProfile.create({
      data: { organizationId, userId: client.id, clientNumber: randomUUID() }
    });
    const otherClientProfile = await transaction.clientProfile.create({
      data: { organizationId, userId: otherClient.id, clientNumber: randomUUID() }
    });
    const clientProperty = await transaction.clientProperty.create({
      data: {
        organizationId,
        clientProfileId: clientProfile.id,
        propertyId: property.id,
        isPrimary: true
      }
    });
    const otherClientProperty = await transaction.clientProperty.create({
      data: {
        organizationId,
        clientProfileId: otherClientProfile.id,
        propertyId: property.id
      }
    });
    const category = await transaction.complaintCategory.findUnique({
      where: { organizationId_slug: { organizationId, slug: "plumbing" } }
    });
    if (!category) throw new Error("Complaint fixture category was not provisioned.");
    const complaint = await transaction.complaint.create({
      data: {
        organizationId,
        reference: `CMP-2026-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
        clientPropertyId: clientProperty.id,
        categoryId: category.id,
        title: "Repair a leaking pipe",
        description: "Water is leaking from the kitchen sink connection.",
        status: ComplaintStatus.UNDER_REVIEW
      }
    });
    await transaction.taskHistory.create({
      data: {
        organizationId,
        complaintId: complaint.id,
        actorUserId: admin.id,
        fromStatus: ComplaintStatus.SUBMITTED,
        toStatus: ComplaintStatus.UNDER_REVIEW
      }
    });
    return {
      organizationId,
      organizationSlug,
      propertyId: property.id,
      clientPropertyId: clientProperty.id,
      otherClientPropertyId: otherClientProperty.id,
      complaintId: complaint.id,
      adminEmail,
      clientEmail,
      otherClientEmail
    };
  });
}

async function cleanupFixture(): Promise<void> {
  const attachmentRows = await withOrganizationTransaction(fixture.organizationId, async (transaction) => ({
    complaints: await transaction.complaintAttachment.findMany({
      where: { organizationId: fixture.organizationId },
      select: { storageKey: true }
    }),
    violations: await transaction.violationAttachment.findMany({
      where: { organizationId: fixture.organizationId },
      select: { storageKey: true }
    })
  }));
  await removeStoredComplaintImages(attachmentRows.complaints);
  await removePrivateImages(attachmentRows.violations);
  await withOrganizationTransaction(fixture.organizationId, async (transaction) => {
    await transaction.auditLog.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.violationHistory.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.violationAppeal.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.violationWarning.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.invoiceEmailLog.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.invoiceVerificationHistory.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.paymentRecord.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.invoiceAdjustment.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.invoiceItem.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.invoice.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.violationFine.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.violationAttachment.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.violation.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.violationCategory.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.taskHistory.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.complaintAttachment.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.taskAssignment.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.notification.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.refreshToken.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.oneTimeToken.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.complaint.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.clientProperty.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.clientProfile.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.employeeProfile.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.userPermissionOverride.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.user.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.complaintCategory.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.property.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.role.deleteMany({ where: { organizationId: fixture.organizationId } });
    await transaction.organization.deleteMany({ where: { id: fixture.organizationId } });
  });
}

describe.skipIf(!enabled)("employee, task, and violation management integration", () => {
  beforeAll(async () => {
    fixture = {
      ...(await createFixture()),
      adminCookies: [],
      clientCookies: [],
      otherClientCookies: [],
      firstEmployee: { id: "", email: `staff-one-${randomUUID().slice(0, 8)}@example.test` },
      secondEmployee: { id: "", email: `staff-two-${randomUUID().slice(0, 8)}@example.test` },
      firstEmployeeCookies: [],
      secondEmployeeCookies: [],
      fieldWorker: { id: "", email: `field-worker-${randomUUID().slice(0, 8)}@example.test` },
      fieldWorkerCookies: [],
      assignmentId: "",
      violationId: ""
    };
    fixture.adminCookies = await login(fixture.organizationSlug, fixture.adminEmail, adminPassword);
    fixture.clientCookies = await login(fixture.organizationSlug, fixture.clientEmail, clientPassword);
    fixture.otherClientCookies = await login(fixture.organizationSlug, fixture.otherClientEmail, otherClientPassword);
  });

  afterAll(async () => {
    if (fixture?.organizationId) await cleanupFixture();
  });

  it("invites, updates, assigns, reassigns, resolves, verifies, and deactivates employees", async () => {
    const clientDirectory = await request(app)
      .get(`/api/admin/clients?search=${encodeURIComponent(fixture.clientEmail)}&page=1&pageSize=10`)
      .set("Cookie", fixture.adminCookies);
    expect(clientDirectory.status).toBe(200);
    expect(clientDirectory.body.data.clients).toHaveLength(1);
    expect(clientDirectory.body.data.clients[0].email).toBe(fixture.clientEmail);
    expect(clientDirectory.body.data.clients[0].clientProfile.clientProperties).toHaveLength(1);

    const clientCannotBrowseDirectory = await request(app)
      .get("/api/admin/clients")
      .set("Cookie", fixture.clientCookies);
    expect(clientCannotBrowseDirectory.status).toBe(403);

    const dashboard = await request(app)
      .get("/api/admin/dashboard")
      .set("Cookie", fixture.adminCookies);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.complaintStatusCounts.some(
      (item: { status: string }) => item.status === "UNDER_REVIEW"
    )).toBe(true);

    fixture.firstEmployeeCookies = await activateEmployee(fixture.firstEmployee.email, fixture.adminCookies);
    const firstProfile = await request(app)
      .get("/api/admin/employees")
      .set("Cookie", fixture.adminCookies);
    expect(firstProfile.status).toBe(200);
    const first = firstProfile.body.data.employees.find((item: { user: { email: string } }) =>
      item.user.email === fixture.firstEmployee.email
    );
    expect(first).toBeDefined();
    fixture.firstEmployee.id = first.id;

    const profileUpdate = await request(app)
      .patch(`/api/admin/employees/${first.id}`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ department: "Plumbing", jobTitle: "Senior plumber" });
    expect(profileUpdate.status).toBe(200);
    expect(profileUpdate.body.data.department).toBe("Plumbing");

    const assignmentDeadline = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const assignment = await request(app)
      .post(`/api/admin/complaints/${fixture.complaintId}/assign`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({
        employeeProfileId: first.id,
        priority: "HIGH",
        instructions: "Inspect the shutoff valve and replace the seal if needed.",
        dueAt: assignmentDeadline
      });
    expect(assignment.status).toBe(200);
    expect(assignment.body.data.priority).toBe("HIGH");
    expect(assignment.body.data.instructions).toContain("shutoff valve");
    fixture.assignmentId = assignment.body.data.id as string;
    const staffNotifications = await request(app)
      .get("/api/staff/notifications")
      .set("Cookie", fixture.firstEmployeeCookies);
    expect(staffNotifications.status).toBe(200);
    expect(staffNotifications.body.data.some((item: { resourceId: string }) =>
      item.resourceId === fixture.complaintId
    )).toBe(true);

    const blockedDeactivation = await request(app)
      .patch(`/api/admin/employees/${first.id}/status`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "SUSPENDED" });
    expect(blockedDeactivation.status).toBe(409);
    expect(blockedDeactivation.body.error.code).toBe("EMPLOYEE_HAS_ACTIVE_TASKS");

    const firstTasks = await request(app)
      .get("/api/staff/tasks?page=1&pageSize=1&priority=HIGH")
      .set("Cookie", fixture.firstEmployeeCookies);
    expect(firstTasks.status).toBe(200);
    expect(firstTasks.body.data.tasks[0].instructions).toContain("shutoff valve");
    expect(firstTasks.body.data.tasks[0].priority).toBe("HIGH");
    expect(firstTasks.body.data.pagination).toMatchObject({ page: 1, pageSize: 1, total: 1, totalPages: 1 });
    const simultaneousAccepts = await Promise.all([
      request(app)
        .patch(`/api/staff/tasks/${fixture.assignmentId}/status`)
        .set("Cookie", fixture.firstEmployeeCookies)
        .set("Origin", origin)
        .send({ status: "ACCEPTED" }),
      request(app)
        .patch(`/api/staff/tasks/${fixture.assignmentId}/status`)
        .set("Cookie", fixture.firstEmployeeCookies)
        .set("Origin", origin)
        .send({ status: "ACCEPTED" })
    ]);
    expect(simultaneousAccepts.map((response) => response.status).sort()).toEqual([200, 409]);
    await request(app)
      .patch(`/api/staff/tasks/${fixture.assignmentId}/status`)
      .set("Cookie", fixture.firstEmployeeCookies)
      .set("Origin", origin)
      .send({ status: "IN_PROGRESS" })
      .expect(200);
    await request(app)
      .post(`/api/staff/tasks/${fixture.assignmentId}/remarks`)
      .set("Cookie", fixture.firstEmployeeCookies)
      .set("Origin", origin)
      .send({ note: "The leak is coming from the worn valve seal." })
      .expect(201);

    fixture.secondEmployeeCookies = await activateEmployee(fixture.secondEmployee.email, fixture.adminCookies);
    const secondList = await request(app)
      .get("/api/admin/employees?page=2&pageSize=1")
      .set("Cookie", fixture.adminCookies);
    expect(secondList.body.data.employees).toHaveLength(1);
    expect(secondList.body.data.pagination.page).toBe(2);
    expect(secondList.body.data.pagination.pageSize).toBe(1);
    expect(secondList.body.data.pagination.total).toBeGreaterThanOrEqual(2);
    const second = secondList.body.data.employees.find((item: { user: { email: string } }) =>
      item.user.email === fixture.secondEmployee.email
    );
    expect(second).toBeDefined();
    fixture.secondEmployee.id = second.id;

    const reassignment = await request(app)
      .post(`/api/admin/complaints/${fixture.complaintId}/assign`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({
        employeeProfileId: second.id,
        priority: "URGENT",
        instructions: "Continue the repair and test for leaks after replacement.",
        dueAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString()
      });
    expect(reassignment.status).toBe(200);
    const secondAssignmentId = reassignment.body.data.id as string;
    expect(secondAssignmentId).not.toBe(fixture.assignmentId);
    const staleTask = await request(app)
      .get(`/api/staff/tasks/${fixture.complaintId}`)
      .set("Cookie", fixture.firstEmployeeCookies);
    expect(staleTask.status).toBe(404);

    const secondTask = await request(app)
      .get(`/api/staff/tasks/${fixture.complaintId}`)
      .set("Cookie", fixture.secondEmployeeCookies);
    expect(secondTask.status).toBe(200);
    expect(secondTask.body.data.assignments[0].dueAt).toBeTruthy();
    await request(app)
      .patch(`/api/staff/tasks/${secondAssignmentId}/status`)
      .set("Cookie", fixture.secondEmployeeCookies)
      .set("Origin", origin)
      .send({ status: "ACCEPTED" })
      .expect(200);
    await request(app)
      .patch(`/api/staff/tasks/${secondAssignmentId}/status`)
      .set("Cookie", fixture.secondEmployeeCookies)
      .set("Origin", origin)
      .send({ status: "IN_PROGRESS" })
      .expect(200);
    await request(app)
      .post(`/api/staff/tasks/${secondAssignmentId}/attachments`)
      .set("Cookie", fixture.secondEmployeeCookies)
      .set("Origin", origin)
      .field("kind", "AFTER_MAINTENANCE")
      .attach("images", samplePng, { filename: "repair-after.png", contentType: "image/png" })
      .expect(201);
    await request(app)
      .post(`/api/staff/tasks/${secondAssignmentId}/attachments`)
      .set("Cookie", fixture.secondEmployeeCookies)
      .set("Origin", origin)
      .field("kind", "BEFORE_MAINTENANCE")
      .attach("images", samplePng, { filename: "repair-before.png", contentType: "image/png" })
      .expect(201);
    await request(app)
      .patch(`/api/staff/tasks/${secondAssignmentId}/status`)
      .set("Cookie", fixture.secondEmployeeCookies)
      .set("Origin", origin)
      .send({ status: "COMPLETED", note: "Replaced the valve seal and confirmed the leak stopped." })
      .expect(200);

    const adminComplaint = await request(app)
      .get(`/api/admin/complaints/${fixture.complaintId}`)
      .set("Cookie", fixture.adminCookies);
    expect(adminComplaint.status).toBe(200);
    expect(adminComplaint.body.data.history.some((item: { eventType: string }) =>
      item.eventType === "REASSIGNED"
    )).toBe(true);
    expect(adminComplaint.body.data.history.some((item: { note: string }) =>
      item.note?.includes("worn valve seal")
    )).toBe(true);
    expect(adminComplaint.body.data.attachments.map((item: { kind: string }) => item.kind))
      .toContain("AFTER_MAINTENANCE");
    expect(adminComplaint.body.data.attachments.map((item: { kind: string }) => item.kind))
      .toContain("BEFORE_MAINTENANCE");

    await request(app)
      .post(`/api/admin/complaints/${fixture.complaintId}/verify`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({})
      .expect(200);
    await request(app)
      .patch(`/api/admin/complaints/${fixture.complaintId}/status`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "CLOSED" })
      .expect(200);

    const employeeDetail = await request(app)
      .get(`/api/admin/employees/${second.id}`)
      .set("Cookie", fixture.adminCookies);
    expect(employeeDetail.status).toBe(200);
    expect(employeeDetail.body.data.pendingAssignments).toBe(0);
    expect(employeeDetail.body.data.completedAssignments).toBe(1);
    await request(app)
      .patch(`/api/admin/employees/${second.id}/status`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "SUSPENDED" })
      .expect(200);
    const reactivated = await request(app)
      .patch(`/api/admin/employees/${second.id}/status`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "ACTIVE" });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.data.status).toBe("ACTIVE");
  });

  it("registers violation evidence, issues notices, scopes client responses, and closes cases", async () => {
    const report = await request(app)
      .get("/api/admin/violation-reports")
      .set("Cookie", fixture.adminCookies);
    expect(report.status).toBe(200);
    expect(report.body.data.totals).toBeDefined();
    expect(Array.isArray(report.body.data.categoryCounts)).toBe(true);

    const reportForbidden = await request(app)
      .get("/api/admin/violation-reports")
      .set("Cookie", fixture.clientCookies);
    expect(reportForbidden.status).toBe(403);

    const options = await request(app)
      .get("/api/admin/violations/options")
      .set("Cookie", fixture.adminCookies);
    expect(options.status).toBe(200);
    expect(options.body.data.some((item: { id: string }) => item.id === fixture.clientPropertyId)).toBe(true);
    const categories = await request(app)
      .get("/api/admin/violation-categories")
      .set("Cookie", fixture.adminCookies);
    expect(categories.status).toBe(200);
    const parkingCategory = categories.body.data.find(
      (item: { code: string }) => item.code === "UNAUTHORIZED_PARKING"
    ) as { id: string } | undefined;
    expect(parkingCategory).toBeDefined();
    if (!parkingCategory) throw new Error("The default parking category was not provisioned.");

    const dueAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    const created = await request(app)
      .post("/api/admin/violations")
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .field("clientPropertyId", fixture.clientPropertyId)
      .field("categoryId", parkingCategory.id)
      .field("title", "Parking in a restricted area")
      .field("description", "A vehicle was parked in a marked fire access lane.")
      .field("locationDescription", "North fire access lane")
      .field("occurredAt", new Date().toISOString())
      .field("reporterRemarks", "Evidence reviewed by staff.")
      .field("dueAt", dueAt)
      .field("allowClientResponse", "true")
      .attach("images", samplePng, { filename: "parking-evidence.png", contentType: "image/png" });
    expect(created.status).toBe(201);
    fixture.violationId = created.body.data.id as string;

    const staffCannotRegister = await request(app)
      .post("/api/admin/violations")
      .set("Cookie", fixture.firstEmployeeCookies)
      .set("Origin", origin)
      .send({});
    expect(staffCannotRegister.status).toBe(403);

    await request(app)
      .patch(`/api/admin/violations/${fixture.violationId}/status`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "UNDER_REVIEW", note: "The report is being reviewed." })
      .expect(200);

    const warning = await request(app)
      .post(`/api/admin/violations/${fixture.violationId}/warnings`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({
        title: "Immediate fire lane clearance required",
        noticeText: "Clear the marked fire lane and keep it unobstructed.",
        dueAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString()
      });
    expect(warning.status).toBe(201);
    const warningId = warning.body.data.id as string;

    const fineProposal = await request(app)
      .post(`/api/admin/violations/${fixture.violationId}/fines`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({
        amount: 2500,
        currency: "PKR",
        reason: "The vehicle obstructed an emergency access lane.",
        dueAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
      });
    expect(fineProposal.status).toBe(201);
    expect(fineProposal.body.data.status).toBe("PENDING_APPROVAL");
    const fineId = fineProposal.body.data.id as string;

    const unauthorizedFineDecision = await request(app)
      .patch(`/api/admin/violations/${fixture.violationId}/fines/${fineId}`)
      .set("Cookie", fixture.otherClientCookies)
      .set("Origin", origin)
      .send({ decision: "APPROVE" });
    expect(unauthorizedFineDecision.status).toBe(403);

    const fineApproval = await request(app)
      .patch(`/api/admin/violations/${fixture.violationId}/fines/${fineId}`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ decision: "APPROVE" });
    expect(fineApproval.status).toBe(200);
    expect(fineApproval.body.data.status).toBe("APPROVED");

    const unauthorizedInvoice = await request(app)
      .post(`/api/admin/violations/${fixture.violationId}/fines/${fineId}/invoice`)
      .set("Cookie", fixture.otherClientCookies)
      .set("Origin", origin)
      .send({});
    expect(unauthorizedInvoice.status).toBe(403);

    const fineInvoice = await request(app)
      .post(`/api/admin/violations/${fixture.violationId}/fines/${fineId}/invoice`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({});
    expect(fineInvoice.status).toBe(201);
    expect(fineInvoice.body.data.source).toBe("VIOLATION_FINE");
    const invoiceId = fineInvoice.body.data.id as string;
    const clientProfileId = fineInvoice.body.data.clientProfileId as string;

    const duplicateInvoice = await request(app)
      .post(`/api/admin/violations/${fixture.violationId}/fines/${fineId}/invoice`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({});
    expect(duplicateInvoice.status).toBe(409);

    const issuedInvoice = await request(app)
      .post(`/api/billing/bills/${invoiceId}/send`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ clientProfileId });
    expect(issuedInvoice.status).toBe(200);
    expect(["APPROVED", "ISSUED", "PAID"]).toContain(issuedInvoice.body.data.status);

    const clientInvoices = await request(app)
      .get("/api/client/invoices")
      .set("Cookie", fixture.clientCookies);
    expect(clientInvoices.status).toBe(200);
    expect(clientInvoices.body.data.some((invoice: { id: string }) => invoice.id === invoiceId)).toBe(true);

    const invoicePdf = await request(app)
      .get(`/api/client/invoices/${invoiceId}/pdf`)
      .set("Cookie", fixture.clientCookies);
    expect(invoicePdf.status).toBe(200);
    expect(invoicePdf.headers["content-type"]).toContain("application/pdf");

    const partialPayment = await request(app)
      .post(`/api/admin/billing/invoices/${invoiceId}/payments`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({
        amount: 1250,
        reference: "BANK-FINE-001",
        paymentMethod: "BANK_TRANSFER",
        receiptNumber: "RCP-FINE-001"
      });
    expect(partialPayment.status).toBe(201);
    expect(partialPayment.body.data.status).toBe("PARTIALLY_PAID");
    expect(partialPayment.body.data.balance).toBe("1250.00");

    const duplicateReceipt = await request(app)
      .post(`/api/admin/billing/invoices/${invoiceId}/payments`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({
        amount: 125,
        paymentMethod: "CASH",
        receiptNumber: "RCP-FINE-001"
      });
    expect(duplicateReceipt.status).toBe(409);

    const finalPayment = await request(app)
      .post(`/api/admin/billing/invoices/${invoiceId}/payments`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({
        amount: 1250,
        reference: "BANK-FINE-002",
        paymentMethod: "BANK_TRANSFER",
        receiptNumber: "RCP-FINE-002"
      });
    expect(finalPayment.status).toBe(201);
    expect(finalPayment.body.data.status).toBe("PAID");
    expect(finalPayment.body.data.balance).toBe("0.00");

    const acknowledged = await request(app)
      .post(`/api/client/violations/${fixture.violationId}/warnings/${warningId}/acknowledge`)
      .set("Cookie", fixture.clientCookies)
      .set("Origin", origin)
      .send({});
    expect(acknowledged.status).toBe(201);
    expect(acknowledged.body.data.status).toBe("ACKNOWLEDGED");

    const appeal = await request(app)
      .post(`/api/client/violations/${fixture.violationId}/appeals`)
      .set("Cookie", fixture.clientCookies)
      .set("Origin", origin)
      .send({ reason: "The vehicle registration was assigned incorrectly and the notice should be reviewed." });
    expect(appeal.status).toBe(201);
    const appealId = appeal.body.data.id as string;

    const duplicateAppeal = await request(app)
      .post(`/api/client/violations/${fixture.violationId}/appeals`)
      .set("Cookie", fixture.clientCookies)
      .set("Origin", origin)
      .send({ reason: "Another duplicate appeal should be rejected." });
    expect(duplicateAppeal.status).toBe(409);

    const reviewedAppeal = await request(app)
      .patch(`/api/admin/violations/${fixture.violationId}/appeals/${appealId}`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "ACCEPTED", reviewNote: "The appeal evidence was confirmed and accepted." });
    expect(reviewedAppeal.status).toBe(200);
    expect(reviewedAppeal.body.data.status).toBe("ACCEPTED");

    await request(app)
      .post(`/api/admin/violations/${fixture.violationId}/remarks`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ note: "Confirm the vehicle registration with security." })
      .expect(201);

    const clientNotices = await request(app)
      .get("/api/client/violations")
      .set("Cookie", fixture.clientCookies);
    expect(clientNotices.status).toBe(200);
    expect(clientNotices.body.data.violations).toHaveLength(1);
    expect(clientNotices.body.data.pagination).toMatchObject({ page: 1, pageSize: 25, total: 1, totalPages: 1 });
    const adminNotices = await request(app)
      .get("/api/admin/violations?page=1&pageSize=1")
      .set("Cookie", fixture.adminCookies);
    expect(adminNotices.status).toBe(200);
    expect(adminNotices.body.data.violations).toHaveLength(1);
    expect(adminNotices.body.data.pagination.pageSize).toBe(1);
    const clientNotifications = await request(app)
      .get("/api/client/notifications")
      .set("Cookie", fixture.clientCookies);
    expect(clientNotifications.status).toBe(200);
    expect(clientNotifications.body.data.some((item: { resourceType: string; resourceId: string }) =>
      item.resourceType === "VIOLATION" && item.resourceId === fixture.violationId
    )).toBe(true);
    const clientNotice = await request(app)
      .get(`/api/client/violations/${fixture.violationId}`)
      .set("Cookie", fixture.clientCookies);
    expect(clientNotice.status).toBe(200);
    expect(clientNotice.body.data.history.some((item: { note: string }) =>
      item.note?.includes("Confirm the vehicle registration")
    )).toBe(false);
    expect(clientNotice.body.data.history.some((item: { eventType: string }) =>
      item.eventType === "WARNING_ISSUED"
    )).toBe(true);
    const evidenceId = clientNotice.body.data.attachments[0].id as string;
    const evidence = await request(app)
      .get(`/api/violations/${fixture.violationId}/attachments/${evidenceId}`)
      .set("Cookie", fixture.clientCookies);
    expect(evidence.status).toBe(200);
    expect(evidence.headers["content-type"]).toContain("image/png");

    const crossClient = await request(app)
      .get(`/api/client/violations/${fixture.violationId}`)
      .set("Cookie", fixture.otherClientCookies);
    expect(crossClient.status).toBe(404);
    const crossClientEvidence = await request(app)
      .get(`/api/violations/${fixture.violationId}/attachments/${evidenceId}`)
      .set("Cookie", fixture.otherClientCookies);
    expect(crossClientEvidence.status).toBe(404);

    await request(app)
      .post(`/api/client/violations/${fixture.violationId}/respond`)
      .set("Cookie", fixture.clientCookies)
      .set("Origin", origin)
      .send({ response: "The vehicle has been moved from the fire lane." })
      .expect(201);
    const adminDetail = await request(app)
      .get(`/api/admin/violations/${fixture.violationId}`)
      .set("Cookie", fixture.adminCookies);
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.body.data.history.some((item: { note: string }) =>
      item.note?.includes("Confirm the vehicle registration")
    )).toBe(true);
    expect(adminDetail.body.data.history.some((item: { eventType: string }) =>
      item.eventType === "CLIENT_RESPONSE"
    )).toBe(true);

    await request(app)
      .patch(`/api/admin/violations/${fixture.violationId}/status`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "ACTION_REQUIRED", note: "Corrective action is required." })
      .expect(200);
    await request(app)
      .patch(`/api/admin/violations/${fixture.violationId}/status`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "RESOLVED" })
      .expect(200);
    await request(app)
      .patch(`/api/admin/violations/${fixture.violationId}/status`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ status: "CLOSED" })
      .expect(200);
    const closedResponse = await request(app)
      .post(`/api/client/violations/${fixture.violationId}/respond`)
      .set("Cookie", fixture.clientCookies)
      .set("Origin", origin)
      .send({ response: "This response should not be accepted after closure." });
    expect(closedResponse.status).toBe(409);

    const auditCount = await withOrganizationTransaction(fixture.organizationId, (transaction) =>
      transaction.auditLog.count({
        where: {
          organizationId: fixture.organizationId,
          entityType: "VIOLATION",
          entityId: fixture.violationId
        }
      })
    );
    expect(auditCount).toBeGreaterThanOrEqual(5);
  });

  it("lets field workers submit photographed reports and limits report access to the reporter", async () => {
    const fieldWorkerHash = await bcrypt.hash(fieldWorkerPassword, 4);
    fixture.fieldWorker.id = await withOrganizationTransaction(fixture.organizationId, async (transaction) => {
      const role = await transaction.role.findUnique({
        where: {
          organizationId_code: {
            organizationId: fixture.organizationId,
            code: RoleCode.FIELD_WORKER
          }
        }
      });
      if (!role) throw new Error("Field worker role was not provisioned.");
      const user = await transaction.user.create({
        data: {
          organizationId: fixture.organizationId,
          roleId: role.id,
          email: fixture.fieldWorker.email,
          displayName: "Management Field Worker",
          passwordHash: fieldWorkerHash,
          status: UserStatus.ACTIVE
        }
      });
      await transaction.employeeProfile.create({
        data: {
          organizationId: fixture.organizationId,
          userId: user.id,
          employeeNumber: `FW-${randomUUID().slice(0, 8)}`
        }
      });
      return user.id;
    });
    fixture.fieldWorkerCookies = await login(
      fixture.organizationSlug,
      fixture.fieldWorker.email,
      fieldWorkerPassword
    );

    const categoryResponse = await request(app)
      .post("/api/admin/violation-categories")
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ name: "Fire Safety", description: "Fire access and safety concerns." });
    expect(categoryResponse.status).toBe(201);
    const categoryId = categoryResponse.body.data.id as string;

    const workerCannotManageCategories = await request(app)
      .post("/api/admin/violation-categories")
      .set("Cookie", fixture.firstEmployeeCookies)
      .set("Origin", origin)
      .send({ name: "Unapproved category" });
    expect(workerCannotManageCategories.status).toBe(403);

    const options = await request(app)
      .get(`/api/staff/violations/options?search=${encodeURIComponent(fixture.clientEmail)}`)
      .set("Cookie", fixture.fieldWorkerCookies);
    expect(options.status).toBe(200);
    expect(options.body.data.categories.some((item: { id: string }) => item.id === categoryId)).toBe(true);
    expect(options.body.data.clientProperties.some((item: { id: string }) => item.id === fixture.clientPropertyId)).toBe(true);

    const noEvidence = await request(app)
      .post("/api/staff/violations")
      .set("Cookie", fixture.fieldWorkerCookies)
      .set("Origin", origin)
      .field("clientPropertyId", fixture.clientPropertyId)
      .field("categoryId", categoryId)
      .field("title", "Fire lane blocked")
      .field("description", "A parked vehicle is blocking emergency fire access.")
      .field("locationDescription", "North entrance")
      .field("occurredAt", new Date().toISOString());
    expect(noEvidence.status).toBe(400);

    const submitted = await request(app)
      .post("/api/staff/violations")
      .set("Cookie", fixture.fieldWorkerCookies)
      .set("Origin", origin)
      .field("clientPropertyId", fixture.clientPropertyId)
      .field("categoryId", categoryId)
      .field("title", "Fire lane blocked")
      .field("description", "A parked vehicle is blocking emergency fire access.")
      .field("locationDescription", "North entrance")
      .field("occurredAt", new Date().toISOString())
      .field("reporterRemarks", "Observed during the evening patrol.")
      .attach("images", samplePng, { filename: "fire-lane.png", contentType: "image/png" });
    expect(submitted.status).toBe(201);
    const reportId = submitted.body.data.id as string;
    expect(submitted.body.data.categorySnapshot).toBe("Fire Safety");

    const reports = await request(app)
      .get("/api/staff/violations")
      .set("Cookie", fixture.fieldWorkerCookies);
    expect(reports.status).toBe(200);
    expect(reports.body.data.violations.some((item: { id: string }) => item.id === reportId)).toBe(true);

    const report = await request(app)
      .get(`/api/staff/violations/${reportId}`)
      .set("Cookie", fixture.fieldWorkerCookies);
    expect(report.status).toBe(200);
    expect(report.body.data.reporterRemarks).toBe("Observed during the evening patrol.");
    const evidenceId = report.body.data.attachments[0].id as string;
    await request(app)
      .get(`/api/violations/${reportId}/attachments/${evidenceId}`)
      .set("Cookie", fixture.fieldWorkerCookies)
      .expect(200);

    await request(app)
      .get(`/api/staff/violations/${reportId}`)
      .set("Cookie", fixture.clientCookies)
      .expect(403);
    await request(app)
      .get("/api/staff/violations/options")
      .set("Cookie", fixture.firstEmployeeCookies)
      .expect(403);
  });

  it("enforces live role permissions and protects Admin access", async () => {
    const overview = await request(app)
      .get("/api/admin/access-control")
      .set("Cookie", fixture.adminCookies);
    expect(overview.status).toBe(200);
    expect(overview.body.data.summary.totalRoles).toBe(5);

    const adminRoleEdit = await request(app)
      .patch("/api/admin/access-control/roles/ADMIN/permissions")
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ module: "DASHBOARD", action: "VIEW", granted: false });
    expect(adminRoleEdit.status).toBe(403);
    expect(adminRoleEdit.body.error.code).toBe("ADMIN_ROLE_PROTECTED");

    const managerEmail = `permission-manager-${randomUUID().slice(0, 8)}@example.test`;
    const managerCookies = await activateEmployee(managerEmail, fixture.adminCookies, "MANAGER");
    const managerDashboard = await request(app)
      .get("/api/admin/dashboard")
      .set("Cookie", managerCookies);
    expect(managerDashboard.status).toBe(200);
    const managerAccessControl = await request(app)
      .get("/api/admin/access-control")
      .set("Cookie", managerCookies);
    expect(managerAccessControl.status).toBe(403);

    const revokeReportView = await request(app)
      .patch("/api/admin/access-control/roles/MANAGER/permissions")
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ module: "REPORTS", action: "VIEW", granted: false });
    expect(revokeReportView.status).toBe(200);
    const managerPermissions = await request(app)
      .get("/api/auth/me")
      .set("Cookie", managerCookies);
    expect(managerPermissions.body.user.permissions).not.toContain("REPORTS:VIEW");
    const deniedReport = await request(app)
      .get("/api/admin/violation-reports")
      .set("Cookie", managerCookies);
    expect(deniedReport.status).toBe(403);

    const employees = await request(app)
      .get("/api/admin/employees?page=1&pageSize=100")
      .set("Cookie", fixture.adminCookies);
    const managerProfile = employees.body.data.employees.find(
      (employee: { user: { email: string } }) => employee.user.email === managerEmail
    );
    expect(managerProfile).toBeDefined();
    const managerOverride = await request(app)
      .put(`/api/admin/access-control/employees/${managerProfile.id}/permissions`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ module: "REPORTS", action: "VIEW", granted: true, reason: "Temporary report access" });
    expect(managerOverride.status).toBe(200);
    const individuallyAllowedReport = await request(app)
      .get("/api/admin/violation-reports")
      .set("Cookie", managerCookies);
    expect(individuallyAllowedReport.status).toBe(200);
    const revokeManagerOverride = await request(app)
      .put(`/api/admin/access-control/employees/${managerProfile.id}/permissions`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({ module: "REPORTS", action: "VIEW", granted: false, reason: "Temporary access ended" });
    expect(revokeManagerOverride.status).toBe(200);
    const deniedAfterOverrideRevoked = await request(app)
      .get("/api/admin/violation-reports")
      .set("Cookie", managerCookies);
    expect(deniedAfterOverrideRevoked.status).toBe(403);
    const clearManagerOverride = await request(app)
      .delete(`/api/admin/access-control/employees/${managerProfile.id}/permissions/${managerOverride.body.data.id}`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin);
    expect(clearManagerOverride.status).toBe(200);

    const restored = await request(app)
      .post("/api/admin/access-control/roles/MANAGER/restore-defaults")
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin)
      .send({});
    expect(restored.status).toBe(200);
    const restoredReport = await request(app)
      .get("/api/admin/violation-reports")
      .set("Cookie", managerCookies);
    expect(restoredReport.status).toBe(200);

    const workerEmail = `permission-worker-${randomUUID().slice(0, 8)}@example.test`;
    const workerCookies = await activateEmployee(workerEmail, fixture.adminCookies, "WORKER");
    const workerBilling = await request(app)
      .get("/api/admin/billing/invoices")
      .set("Cookie", workerCookies);
    expect(workerBilling.status).toBe(403);

    const fieldFineApproval = await request(app)
      .patch(`/api/admin/violations/${fixture.violationId}/fines/${randomUUID()}`)
      .set("Cookie", fixture.fieldWorkerCookies)
      .set("Origin", origin)
      .send({ status: "APPROVED" });
    expect(fieldFineApproval.status).toBe(403);

    const revokedSessions = await request(app)
      .delete(`/api/admin/employees/${fixture.firstEmployee.id}/sessions`)
      .set("Cookie", fixture.adminCookies)
      .set("Origin", origin);
    expect(revokedSessions.status).toBe(200);
    expect(revokedSessions.body.data.revokedSessions).toBeGreaterThan(0);
    const revokedEmployeeSession = await request(app)
      .get("/api/auth/me")
      .set("Cookie", fixture.firstEmployeeCookies);
    expect(revokedEmployeeSession.status).toBe(401);

    const bootstrapUsername = `bootstrap-${randomUUID().slice(0, 8)}`;
    await withOrganizationTransaction(fixture.organizationId, async (transaction) => {
      await transaction.user.update({
        where: {
          organizationId_email: {
            organizationId: fixture.organizationId,
            email: fixture.adminEmail
          }
        },
        data: { username: bootstrapUsername, isOriginalSuperAdmin: true }
      });
    });
    const superAdminLogin = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({
        organizationSlug: fixture.organizationSlug,
        email: bootstrapUsername,
        password: adminPassword
      });
    expect(superAdminLogin.status).toBe(200);
    expect(superAdminLogin.body.user.isOriginalSuperAdmin).toBe(true);
    expect(superAdminLogin.body.user.role).toBe("ADMIN");
    const superAdminCookies = sessionCookies(superAdminLogin);
    const adminDashboard = await request(app)
      .get("/api/admin/dashboard")
      .set("Cookie", superAdminCookies);
    expect(adminDashboard.status).toBe(200);

    const adminRole = await withOrganizationTransaction(fixture.organizationId, async (transaction) => {
      const role = await transaction.role.findUniqueOrThrow({
        where: { organizationId_code: { organizationId: fixture.organizationId, code: RoleCode.ADMIN } },
        select: { id: true }
      });
      await transaction.rolePermission.updateMany({
        where: { organizationId: fixture.organizationId, roleId: role.id },
        data: { granted: false }
      });
      const dashboardPermission = await transaction.permission.findUniqueOrThrow({
        where: { module_action: { module: "DASHBOARD", action: "VIEW" } },
        select: { id: true }
      });
      await transaction.rolePermission.update({
        where: {
          organizationId_roleId_permissionId: {
            organizationId: fixture.organizationId,
            roleId: role.id,
            permissionId: dashboardPermission.id
          }
        },
        data: { granted: true }
      });
      return role.id;
    });
    expect(adminRole).toBeTruthy();
    const additionalAdminEmail = `additional-admin-${randomUUID().slice(0, 8)}@example.test`;
    const additionalAdminCookies = await activateEmployee(
      additionalAdminEmail,
      superAdminCookies,
      "ADMIN"
    );
    const additionalAdminPermissions = await request(app)
      .get("/api/auth/me")
      .set("Cookie", additionalAdminCookies);
    expect(additionalAdminPermissions.status).toBe(200);
    expect(additionalAdminPermissions.body.user.permissions).toEqual(["DASHBOARD:VIEW"]);
    const additionalAdminAccessControl = await request(app)
      .get("/api/admin/access-control")
      .set("Cookie", additionalAdminCookies);
    expect(additionalAdminAccessControl.status).toBe(403);

    const suspendSuperAdmin = await request(app)
      .patch(`/api/admin/users/${superAdminLogin.body.user.id}/status`)
      .set("Cookie", superAdminCookies)
      .set("Origin", origin)
      .send({ status: "SUSPENDED" });
    expect(suspendSuperAdmin.status).toBe(403);
    expect(suspendSuperAdmin.body.error.code).toBe("ORIGINAL_SUPER_ADMIN_PROTECTED");

    await expect(withOrganizationTransaction(fixture.organizationId, async (transaction) => {
      const clientRole = await transaction.role.findUniqueOrThrow({
        where: {
          organizationId_code: {
            organizationId: fixture.organizationId,
            code: RoleCode.CLIENT
          }
        },
        select: { id: true }
      });
      await transaction.user.update({
        where: { id: superAdminLogin.body.user.id },
        data: { roleId: clientRole.id }
      });
    })).rejects.toThrow();
  });
});
