import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PropertyType, RoleCode, UserStatus } from "./generated/prisma/client.js";
import { app } from "./app.js";
import { withOrganizationTransaction } from "./config/prisma.js";
import { removeStoredComplaintImages } from "./services/complaint-attachments.service.js";

const enabled = process.env.CMP_RUN_AUTH_INTEGRATION_TESTS === "true";
const origin = "http://localhost:5173";
const adminPassword = "Complaint-Admin-Pass-7!";
const clientPassword = "Complaint-Client-Pass-7!";
const staffPassword = "Complaint-Staff-Pass-7!";
const outsiderPassword = "Complaint-Outsider-Pass-7!";
const otherClientPassword = "Complaint-Other-Client-7!";
const samplePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS8sAAAAASUVORK5CYII=",
  "base64"
);

interface Fixture {
  organizationId: string;
  organizationSlug: string;
  propertyId: string;
  categoryId: string;
  adminEmail: string;
  clientEmail: string;
  staffEmail: string;
  outsiderEmail: string;
  otherClientEmail: string;
}

let fixture: Fixture;

function cookies(response: request.Response): string[] {
  const setCookies = response.headers["set-cookie"] as string[] | undefined;
  expect(setCookies).toBeDefined();
  return (setCookies ?? []).map((cookie) => cookie.split(";", 1)[0] as string);
}

async function login(email: string, password: string): Promise<string[]> {
  const response = await request(app)
    .post("/api/auth/login")
    .set("Origin", origin)
    .send({ organizationSlug: fixture.organizationSlug, email, password });
  expect(response.status).toBe(200);
  return cookies(response);
}

async function createFixture(): Promise<Fixture> {
  const organizationId = randomUUID();
  const organizationSlug = `complaint-test-${randomUUID().slice(0, 8)}`;
  const users = {
    adminEmail: "complaint-admin@example.test",
    clientEmail: "complaint-client@example.test",
    staffEmail: "complaint-staff@example.test",
    outsiderEmail: "complaint-outsider@example.test",
    otherClientEmail: "complaint-other-client@example.test"
  };
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.organization.create({
      data: { id: organizationId, name: "Complaint lifecycle fixture", slug: organizationSlug }
    });
    const adminRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.ADMIN } }
    });
    const clientRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.CLIENT } }
    });
    const staffRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.WORKER } }
    });
    const property = await transaction.property.create({
      data: {
        organizationId,
        code: "CMP-HOME-1",
        name: "Cedar House",
        propertyType: PropertyType.RESIDENTIAL,
        addressLine1: "41 Cedar Lane",
        city: "Testville"
      }
    });
    const category = await transaction.complaintCategory.findUnique({
      where: { organizationId_slug: { organizationId, slug: "plumbing" } }
    });
    if (!adminRole || !clientRole || !staffRole || !category) {
      throw new Error("Complaint fixture roles or default categories were not provisioned.");
    }
    await transaction.rolePermission.updateMany({
      where: { organizationId, roleId: adminRole.id },
      data: { granted: true }
    });

    const [adminHash, clientHash, staffHash, outsiderHash, otherClientHash] = await Promise.all([
      bcrypt.hash(adminPassword, 4),
      bcrypt.hash(clientPassword, 4),
      bcrypt.hash(staffPassword, 4),
      bcrypt.hash(outsiderPassword, 4),
      bcrypt.hash(otherClientPassword, 4)
    ]);
    const admin = await transaction.user.create({
      data: {
        organizationId,
        roleId: adminRole.id,
        email: users.adminEmail,
        displayName: "Complaint Admin",
        passwordHash: adminHash,
        status: UserStatus.ACTIVE
      }
    });
    const client = await transaction.user.create({
      data: {
        organizationId,
        roleId: clientRole.id,
        email: users.clientEmail,
        displayName: "Complaint Client",
        passwordHash: clientHash,
        status: UserStatus.ACTIVE
      }
    });
    const staff = await transaction.user.create({
      data: {
        organizationId,
        roleId: staffRole.id,
        email: users.staffEmail,
        displayName: "Assigned Technician",
        passwordHash: staffHash,
        status: UserStatus.ACTIVE
      }
    });
    const outsider = await transaction.user.create({
      data: {
        organizationId,
        roleId: staffRole.id,
        email: users.outsiderEmail,
        displayName: "Unassigned Technician",
        passwordHash: outsiderHash,
        status: UserStatus.ACTIVE
      }
    });
    const otherClient = await transaction.user.create({
      data: {
        organizationId,
        roleId: clientRole.id,
        email: users.otherClientEmail,
        displayName: "Another Client",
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
    await transaction.employeeProfile.create({
      data: { organizationId, userId: staff.id, employeeNumber: randomUUID() }
    });
    await transaction.employeeProfile.create({
      data: { organizationId, userId: outsider.id, employeeNumber: randomUUID() }
    });
    await transaction.clientProperty.create({
      data: {
        organizationId,
        clientProfileId: clientProfile.id,
        propertyId: property.id,
        isPrimary: true
      }
    });
    await transaction.clientProperty.create({
      data: {
        organizationId,
        clientProfileId: otherClientProfile.id,
        propertyId: property.id
      }
    });
    return {
      organizationId,
      organizationSlug,
      propertyId: property.id,
      categoryId: category.id,
      ...users
    };
  });
}

async function removeFixture(organizationId: string): Promise<void> {
  await withOrganizationTransaction(organizationId, async (transaction) => {
    const imageRows = await transaction.complaintAttachment.findMany({
      where: { organizationId },
      select: {
        storageKey: true,
        originalName: true,
        contentType: true,
        kind: true,
        sizeBytes: true
      }
    });
    await removeStoredComplaintImages(imageRows);
    await transaction.auditLog.deleteMany({ where: { organizationId } });
    await transaction.taskHistory.deleteMany({ where: { organizationId } });
    await transaction.complaintAttachment.deleteMany({ where: { organizationId } });
    await transaction.taskAssignment.deleteMany({ where: { organizationId } });
    await transaction.notification.deleteMany({ where: { organizationId } });
    await transaction.refreshToken.deleteMany({ where: { organizationId } });
    await transaction.oneTimeToken.deleteMany({ where: { organizationId } });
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

describe.skipIf(!enabled)("complaint management integration", () => {
  beforeAll(async () => {
    fixture = await createFixture();
  });

  afterAll(async () => {
    if (fixture) await removeFixture(fixture.organizationId);
  });

  it("accepts trusted Capacitor origins for mobile sessions", async () => {
    const mobileLogin = await request(app)
      .post("/api/auth/login")
      .set("Origin", "capacitor://localhost")
      .send({
        organizationSlug: fixture.organizationSlug,
        email: fixture.adminEmail,
        password: adminPassword
      });
    expect(mobileLogin.status).toBe(200);
    expect(mobileLogin.headers["access-control-allow-origin"]).toBe("capacitor://localhost");
    expect((mobileLogin.headers["set-cookie"] as string[]).every((cookie) =>
      /SameSite=None/i.test(cookie) && /; Secure/i.test(cookie)
    )).toBe(true);

    const androidPreflight = await request(app)
      .options("/api/staff/tasks/00000000-0000-4000-8000-000000000000/attachments")
      .set("Origin", "https://localhost")
      .set("Access-Control-Request-Method", "POST");
    expect(androidPreflight.headers["access-control-allow-origin"]).toBe("https://localhost");
    expect(androidPreflight.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("completes secure client submission, staff resolution, admin verification, closure, and reopening", async () => {
    const clientCookies = await login(fixture.clientEmail, clientPassword);
    const adminCookies = await login(fixture.adminEmail, adminPassword);
    const staffCookies = await login(fixture.staffEmail, staffPassword);
    const outsiderCookies = await login(fixture.outsiderEmail, outsiderPassword);
    const otherClientCookies = await login(fixture.otherClientEmail, otherClientPassword);

    const initialPolicy = await request(app)
      .get("/api/admin/maintenance-evidence-policy")
      .set("Cookie", adminCookies);
    expect(initialPolicy.status).toBe(200);
    expect(initialPolicy.body.data).toEqual({
      requireBeforeMaintenancePhoto: true,
      requireAfterMaintenancePhoto: true
    });
    const relaxedPolicy = await request(app)
      .patch("/api/admin/maintenance-evidence-policy")
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ requireBeforeMaintenancePhoto: false });
    expect(relaxedPolicy.status).toBe(200);
    expect(relaxedPolicy.body.data.requireBeforeMaintenancePhoto).toBe(false);
    await request(app)
      .patch("/api/admin/maintenance-evidence-policy")
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ requireBeforeMaintenancePhoto: true, requireAfterMaintenancePhoto: true })
      .expect(200);

    const categories = await request(app)
      .get("/api/client/complaint-categories")
      .set("Cookie", clientCookies);
    expect(categories.status).toBe(200);
    expect(categories.body.data.some((item: { id: string }) => item.id === fixture.categoryId)).toBe(true);

    const spoofedImage = await request(app)
      .post("/api/client/complaints")
      .set("Origin", origin)
      .set("Cookie", clientCookies)
      .field("propertyId", fixture.propertyId)
      .field("categoryId", fixture.categoryId)
      .field("title", "Broken kitchen faucet")
      .field("description", "The kitchen faucet has been leaking since yesterday.")
      .attach("images", Buffer.from("#!/bin/sh\necho unsafe"), {
        filename: "script.png",
        contentType: "image/png"
      });
    expect(spoofedImage.status).toBe(400);

    const submitted = await request(app)
      .post("/api/client/complaints")
      .set("Origin", origin)
      .set("Cookie", clientCookies)
      .field("propertyId", fixture.propertyId)
      .field("categoryId", fixture.categoryId)
      .field("title", "Kitchen faucet leak")
      .field("description", "The kitchen faucet has been leaking since yesterday.")
      .field("priority", "HIGH")
      .attach("images", samplePng, {
        filename: "../../kitchen-leak.png",
        contentType: "image/png"
      });
    expect(submitted.status).toBe(201);
    const complaintId = submitted.body.data.id as string;
    const reference = submitted.body.data.reference as string;
    expect(reference).toMatch(/^CMP-\d{4}-[A-F0-9]{23}$/);
    expect(submitted.body.data.status).toBe("SUBMITTED");

    const clientCannotAssign = await request(app)
      .post(`/api/admin/complaints/${complaintId}/assign`)
      .set("Origin", origin)
      .set("Cookie", clientCookies)
      .send({ employeeProfileId: randomUUID() });
    expect(clientCannotAssign.status).toBe(403);

    const otherClientRead = await request(app)
      .get(`/api/client/complaints/${complaintId}`)
      .set("Cookie", otherClientCookies);
    expect(otherClientRead.status).toBe(404);

    const initialDetail = await request(app)
      .get(`/api/client/complaints/${complaintId}`)
      .set("Cookie", clientCookies);
    expect(initialDetail.status).toBe(200);
    expect(initialDetail.body.data.history.map((item: { toStatus: string }) => item.toStatus))
      .toEqual(["SUBMITTED"]);
    expect(initialDetail.body.data).not.toHaveProperty("remarks");
    const submissionImage = initialDetail.body.data.attachments[0] as { id: string; storageKey?: string };
    expect(submissionImage).toBeDefined();
    expect(submissionImage).not.toHaveProperty("storageKey");

    const review = await request(app)
      .patch(`/api/admin/complaints/${complaintId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "UNDER_REVIEW" });
    expect(review.status).toBe(200);

    const filtered = await request(app)
      .get(`/api/admin/complaints?search=${reference}&status=UNDER_REVIEW&categoryId=${fixture.categoryId}&priority=HIGH&from=${new Date().toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`)
      .set("Cookie", adminCookies);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.complaints).toHaveLength(1);
    expect(filtered.body.data.complaints[0].reference).toBe(reference);

    const priority = await request(app)
      .patch(`/api/admin/complaints/${complaintId}/priority`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ priority: "URGENT" });
    expect(priority.status).toBe(200);
    expect(priority.body.data.priority).toBe("URGENT");

    const remark = await request(app)
      .post(`/api/admin/complaints/${complaintId}/remarks`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ body: "Coordinate the building water shutoff with the resident." });
    expect(remark.status).toBe(201);

    const staffList = await request(app)
      .get("/api/admin/maintenance-staff")
      .set("Cookie", adminCookies);
    expect(staffList.status).toBe(200);
    const assignedEmployee = staffList.body.data.find(
      (item: { user: { displayName: string } }) => item.user.displayName === "Assigned Technician"
    );
    expect(assignedEmployee).toBeDefined();
    const assignment = await request(app)
      .post(`/api/admin/complaints/${complaintId}/assign`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ employeeProfileId: assignedEmployee.id });
    expect(assignment.status).toBe(200);
    const assignmentId = assignment.body.data.id as string;

    const unassignedStaffRead = await request(app)
      .get(`/api/staff/tasks/${complaintId}`)
      .set("Cookie", outsiderCookies);
    expect(unassignedStaffRead.status).toBe(404);
    const unsafeImage = await request(app)
      .get(`/api/complaints/${complaintId}/attachments/${submissionImage.id}`)
      .set("Cookie", outsiderCookies);
    expect(unsafeImage.status).toBe(403);

    const startWork = await request(app)
      .patch(`/api/staff/tasks/${assignmentId}/status`)
      .set("Origin", origin)
      .set("Cookie", staffCookies)
      .send({ status: "IN_PROGRESS", note: "Inspected the shutoff valve." });
    expect(startWork.status).toBe(200);

    const afterImage = await request(app)
      .post(`/api/staff/tasks/${assignmentId}/attachments`)
      .set("Origin", origin)
      .set("Cookie", staffCookies)
      .field("kind", "AFTER_MAINTENANCE")
      .attach("images", samplePng, { filename: "after.png", contentType: "image/png" });
    expect(afterImage.status).toBe(201);
    expect(afterImage.body.data[0].taskAssignmentId).toBe(assignmentId);

    const missingWorkSummary = await request(app)
      .patch(`/api/staff/tasks/${assignmentId}/status`)
      .set("Origin", origin)
      .set("Cookie", staffCookies)
      .send({ status: "COMPLETED" });
    expect(missingWorkSummary.status).toBe(400);

    const prematureResolve = await request(app)
      .patch(`/api/staff/tasks/${assignmentId}/status`)
      .set("Origin", origin)
      .set("Cookie", staffCookies)
      .send({
        status: "COMPLETED",
        note: "Replaced the worn valve seal and confirmed the leak has stopped."
      });
    expect(prematureResolve.status).toBe(409);
    expect(prematureResolve.body.error.code).toBe("MAINTENANCE_EVIDENCE_REQUIRED");

    const beforeImage = await request(app)
      .post(`/api/staff/tasks/${assignmentId}/attachments`)
      .set("Origin", origin)
      .set("Cookie", staffCookies)
      .field("kind", "BEFORE_MAINTENANCE")
      .attach("images", samplePng, { filename: "before.png", contentType: "image/png" })
      .expect(201);
    const duplicateBeforeImage = await request(app)
      .post(`/api/staff/tasks/${assignmentId}/attachments`)
      .set("Origin", origin)
      .set("Cookie", staffCookies)
      .field("kind", "BEFORE_MAINTENANCE")
      .attach("images", samplePng, { filename: "duplicate.png", contentType: "image/png" })
      .expect(201);
    expect(duplicateBeforeImage.body.data[0].id).toBe(beforeImage.body.data[0].id);

    const resolve = await request(app)
      .patch(`/api/staff/tasks/${assignmentId}/status`)
      .set("Origin", origin)
      .set("Cookie", staffCookies)
      .send({
        status: "COMPLETED",
        note: "Replaced the worn valve seal and confirmed the leak has stopped."
      });
    expect(resolve.status).toBe(200);
    expect(resolve.body.data.complaintStatus).toBe("RESOLVED");

    const prematureClose = await request(app)
      .patch(`/api/admin/complaints/${complaintId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "CLOSED" });
    expect(prematureClose.status).toBe(409);

    const verify = await request(app)
      .post(`/api/admin/complaints/${complaintId}/verify`)
      .set("Origin", origin)
      .set("Cookie", adminCookies);
    expect(verify.status).toBe(200);
    expect(verify.body.data.status).toBe("VERIFIED");

    const close = await request(app)
      .patch(`/api/admin/complaints/${complaintId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "CLOSED" });
    expect(close.status).toBe(200);

    const reopen = await request(app)
      .patch(`/api/admin/complaints/${complaintId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "REOPENED" });
    expect(reopen.status).toBe(200);
    expect(reopen.body.data.status).toBe("REOPENED");

    const clientDetail = await request(app)
      .get(`/api/client/complaints/${complaintId}`)
      .set("Cookie", clientCookies);
    expect(clientDetail.status).toBe(200);
    expect(clientDetail.body.data.status).toBe("REOPENED");
    expect(clientDetail.body.data).not.toHaveProperty("remarks");
    expect(clientDetail.body.data.assignments[0].employeeProfile.user.displayName)
      .toBe("Assigned Technician");
    expect(clientDetail.body.data.history.map((item: { toStatus: string }) => item.toStatus))
      .toEqual(["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED", "VERIFIED", "CLOSED", "REOPENED"]);
    expect(clientDetail.body.data.attachments.map((item: { kind: string }) => item.kind).sort())
      .toEqual(["AFTER_MAINTENANCE", "BEFORE_MAINTENANCE", "SUBMISSION"]);

    const imageResponse = await request(app)
      .get(`/api/complaints/${complaintId}/attachments/${submissionImage.id}`)
      .set("Cookie", clientCookies);
    expect(imageResponse.status).toBe(200);
    expect(imageResponse.headers["content-type"]).toContain("image/png");
    expect(imageResponse.headers["x-content-type-options"]).toBe("nosniff");
    expect(imageResponse.headers["cache-control"]).toContain("no-store");
    const afterImageResponse = await request(app)
      .get(`/api/complaints/${complaintId}/attachments/${afterImage.body.data[0].id}`)
      .set("Cookie", clientCookies);
    expect(afterImageResponse.status).toBe(200);
    const otherClientImage = await request(app)
      .get(`/api/complaints/${complaintId}/attachments/${afterImage.body.data[0].id}`)
      .set("Cookie", otherClientCookies);
    expect(otherClientImage.status).toBe(404);

    const notifications = await request(app)
      .get("/api/client/notifications")
      .set("Cookie", clientCookies);
    expect(notifications.status).toBe(200);
    expect(notifications.body.data.length).toBeGreaterThanOrEqual(6);
  });

  it("supports rejection with a public status history and client notification", async () => {
    const clientCookies = await login(fixture.clientEmail, clientPassword);
    const adminCookies = await login(fixture.adminEmail, adminPassword);
    const submitted = await request(app)
      .post("/api/client/complaints")
      .set("Origin", origin)
      .set("Cookie", clientCookies)
      .send({
        propertyId: fixture.propertyId,
        categoryId: fixture.categoryId,
        title: "Duplicate maintenance request",
        description: "This request duplicates an existing maintenance report."
      });
    expect(submitted.status).toBe(201);
    const complaintId = submitted.body.data.id as string;

    const rejected = await request(app)
      .patch(`/api/admin/complaints/${complaintId}/status`)
      .set("Origin", origin)
      .set("Cookie", adminCookies)
      .send({ status: "REJECTED" });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe("REJECTED");

    const detail = await request(app)
      .get(`/api/client/complaints/${complaintId}`)
      .set("Cookie", clientCookies);
    expect(detail.body.data.history.map((item: { toStatus: string }) => item.toStatus))
      .toEqual(["SUBMITTED", "REJECTED"]);
    const notifications = await request(app)
      .get("/api/client/notifications")
      .set("Cookie", clientCookies);
    expect(notifications.body.data.some((item: { resourceId: string }) => item.resourceId === complaintId))
      .toBe(true);
  });
});
