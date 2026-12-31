import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AssignmentStatus, ComplaintStatus, PropertyType, RoleCode, UserStatus } from "./generated/prisma/client.js";
import { app } from "./app.js";
import { withOrganizationTransaction } from "./config/prisma.js";
import { createMonthlyInvoicesForOrganization } from "./services/billing.service.js";
import { removeBillingAttachments } from "./services/private-billing-storage.service.js";

const mailer = vi.hoisted(() => ({
  calls: [] as Array<{ recipient: string; invoiceNumber: string; pdf: Buffer }>,
  failNext: true
}));

vi.mock("./services/email.service.js", () => ({
  ensureEmailConfigured: vi.fn(),
  isEmailConfigured: vi.fn(() => false),
  sendActionEmail: vi.fn(),
  sendInvoiceEmail: vi.fn(async (input: { recipient: string; invoiceNumber: string; pdf: Buffer }) => {
    mailer.calls.push(input);
    if (mailer.failNext) {
      mailer.failNext = false;
      throw new Error("SMTP unavailable");
    }
  })
}));

const enabled = process.env.CMP_RUN_AUTH_INTEGRATION_TESTS === "true";
const origin = "http://localhost:5173";
const password = "Billing-Integration-Pass-7!";

interface BillingFixture {
  organizationId: string;
  slug: string;
  adminEmail: string;
  managerEmail: string;
  workerEmail: string;
  fieldWorkerEmail: string;
  clientEmail: string;
  otherClientEmail: string;
  noWorkEmail: string;
  complaintIds: {
    firstBillable: string;
    nonBillable: string;
    incomplete: string;
    unapproved: string;
    cancelled: string;
  };
  taskAssignmentIds: {
    firstBillable: string;
    nonBillable: string;
  };
}

let fixture: BillingFixture;
let serviceId: string;

function cookies(response: request.Response): string[] {
  return ((response.headers["set-cookie"] as string[] | undefined) ?? [])
    .map((cookie) => cookie.split(";", 1)[0] as string);
}

async function login(email: string): Promise<string[]> {
  const response = await request(app)
    .post("/api/auth/login")
    .set("Origin", origin)
    .send({ organizationSlug: fixture.slug, email, password });
  expect(response.status).toBe(200);
  return cookies(response);
}

async function createFixture(): Promise<BillingFixture> {
  const organizationId = randomUUID();
  const slug = `billing-test-${randomUUID().slice(0, 8)}`;
  const adminEmail = `billing-admin-${randomUUID().slice(0, 8)}@example.test`;
  const managerEmail = `billing-manager-${randomUUID().slice(0, 8)}@example.test`;
  const workerEmail = `billing-worker-${randomUUID().slice(0, 8)}@example.test`;
  const fieldWorkerEmail = `billing-field-${randomUUID().slice(0, 8)}@example.test`;
  const clientEmail = `billing-client-${randomUUID().slice(0, 8)}@example.test`;
  const otherClientEmail = `billing-other-${randomUUID().slice(0, 8)}@example.test`;
  const noWorkEmail = `billing-empty-${randomUUID().slice(0, 8)}@example.test`;
  const resolvedAt = new Date("2026-12-20T12:00:00.000Z");

  const result = await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.organization.create({ data: { id: organizationId, name: "Billing Test Community", slug } });
    const roles = await transaction.role.findMany({
      where: { organizationId },
      select: { id: true, code: true }
    });
    const role = (code: RoleCode) => {
      const found = roles.find((item) => item.code === code);
      if (!found) throw new Error(`Missing ${code} role.`);
      return found.id;
    };
    const adminRoleId = role(RoleCode.ADMIN);
    await transaction.rolePermission.updateMany({
      where: { organizationId, roleId: adminRoleId },
      data: { granted: true }
    });
    const [passwordHash] = await Promise.all([bcrypt.hash(password, 4)]);
    const admin = await transaction.user.create({
      data: {
        organizationId,
        roleId: adminRoleId,
        email: adminEmail,
        displayName: "Billing Admin",
        passwordHash
      }
    });
    await transaction.user.create({
      data: { organizationId, roleId: role(RoleCode.MANAGER), email: managerEmail, displayName: "Billing Manager", passwordHash }
    });
    const client = await transaction.user.create({
      data: { organizationId, roleId: role(RoleCode.CLIENT), email: clientEmail, displayName: "Billing Client", passwordHash }
    });
    const otherClient = await transaction.user.create({
      data: { organizationId, roleId: role(RoleCode.CLIENT), email: otherClientEmail, displayName: "Other Client", passwordHash }
    });
    const noWorkClient = await transaction.user.create({
      data: { organizationId, roleId: role(RoleCode.CLIENT), email: noWorkEmail, displayName: "No Work Client", passwordHash }
    });
    const employee = await transaction.user.create({
      data: { organizationId, roleId: role(RoleCode.WORKER), email: workerEmail, displayName: "Billing Technician", passwordHash }
    });
    await transaction.user.create({
      data: { organizationId, roleId: role(RoleCode.FIELD_WORKER), email: fieldWorkerEmail, displayName: "Billing Field Worker", passwordHash }
    });
    const employeeProfile = await transaction.employeeProfile.create({
      data: { organizationId, userId: employee.id, employeeNumber: `EMP-${randomUUID().slice(0, 8)}` }
    });
    const [clientProfile, otherClientProfile] = await Promise.all([
      transaction.clientProfile.create({
        data: { organizationId, userId: client.id, clientNumber: `CL-${randomUUID().slice(0, 8)}` }
      }),
      transaction.clientProfile.create({
        data: { organizationId, userId: otherClient.id, clientNumber: `CL-${randomUUID().slice(0, 8)}` }
      })
    ]);
    await transaction.clientProfile.create({
      data: { organizationId, userId: noWorkClient.id, clientNumber: `CL-${randomUUID().slice(0, 8)}` }
    });
    const [property, otherProperty] = await Promise.all([
      transaction.property.create({
        data: {
          organizationId, code: `UNIT-${randomUUID().slice(0, 5)}`, name: "Apartment A-302",
          propertyType: PropertyType.RESIDENTIAL, addressLine1: "1 Billing Way", city: "Test City"
        }
      }),
      transaction.property.create({
        data: {
          organizationId, code: `UNIT-${randomUUID().slice(0, 5)}`, name: "Apartment B-201",
          propertyType: PropertyType.RESIDENTIAL, addressLine1: "2 Billing Way", city: "Test City"
        }
      })
    ]);
    const [clientProperty, otherClientProperty] = await Promise.all([
      transaction.clientProperty.create({
        data: { organizationId, clientProfileId: clientProfile.id, propertyId: property.id, isPrimary: true }
      }),
      transaction.clientProperty.create({
        data: { organizationId, clientProfileId: otherClientProfile.id, propertyId: otherProperty.id, isPrimary: true }
      })
    ]);
    const category = await transaction.complaintCategory.findUnique({
      where: { organizationId_slug: { organizationId, slug: "plumbing" } }
    });
    if (!category) throw new Error("Missing default plumbing complaint category.");
    const serviceCategory = await transaction.serviceCategory.create({
      data: { organizationId, name: "Maintenance" }
    });
    const service = await transaction.maintenanceService.create({
      data: { organizationId, categoryId: serviceCategory.id, name: "Pipe repair" }
    });
    await transaction.servicePricing.create({
      data: { organizationId, serviceId: service.id, unitPrice: "100.00", updatedById: admin.id, currency: "PKR" }
    });
    await transaction.billingSettings.create({
      data: {
        organizationId,
        currency: "PKR",
        taxPercent: "10.00",
        discountPercent: "5.00",
        dueDays: 14,
        billingDay: 1,
        timeZone: "Asia/Karachi"
      }
    });

    const createComplaint = async (
      clientPropertyId: string,
      status: ComplaintStatus,
      billable: boolean,
      endedAt: Date | null,
      cancelled = false
    ) => {
      const complaint = await transaction.complaint.create({
        data: {
          organizationId,
          reference: `BILL-${randomUUID().slice(0, 8)}`,
          clientPropertyId,
          categoryId: category.id,
          title: "Pipe maintenance",
          description: "Test billing maintenance work item",
          status,
          resolvedAt: endedAt,
          billable,
          maintenanceServiceId: service.id,
          billableQuantity: 1
        }
      });
      const assignment = await transaction.taskAssignment.create({
        data: {
          organizationId,
          complaintId: complaint.id,
          employeeProfileId: employeeProfile.id,
          assignedByUserId: admin.id,
          status: cancelled
            ? AssignmentStatus.CANCELLED
            : endedAt ? AssignmentStatus.COMPLETED : AssignmentStatus.IN_PROGRESS,
          assignedAt: new Date("2026-12-10T10:00:00.000Z"),
          endedAt
        }
      });
      return { complaintId: complaint.id, assignmentId: assignment.id };
    };

    const firstBillable = await createComplaint(clientProperty.id, ComplaintStatus.VERIFIED, false, resolvedAt);
    await createComplaint(
      clientProperty.id,
      ComplaintStatus.VERIFIED,
      true,
      new Date("2026-12-25T12:00:00.000Z")
    );
    await createComplaint(otherClientProperty.id, ComplaintStatus.VERIFIED, true, resolvedAt);
    const nonBillable = await createComplaint(clientProperty.id, ComplaintStatus.VERIFIED, false, resolvedAt);
    const incomplete = await createComplaint(clientProperty.id, ComplaintStatus.IN_PROGRESS, true, null);
    const unapproved = await createComplaint(clientProperty.id, ComplaintStatus.RESOLVED, true, resolvedAt);
    const cancelled = await createComplaint(clientProperty.id, ComplaintStatus.REJECTED, true, resolvedAt, true);
    await transaction.auditLog.deleteMany({ where: { organizationId } });
    return {
      serviceId: service.id,
      taskAssignmentIds: {
        firstBillable: firstBillable.assignmentId,
        nonBillable: nonBillable.assignmentId
      },
      complaintIds: {
        firstBillable: firstBillable.complaintId,
        nonBillable: nonBillable.complaintId,
        incomplete: incomplete.complaintId,
        unapproved: unapproved.complaintId,
        cancelled: cancelled.complaintId
      }
    };
  });
  serviceId = result.serviceId;
  return {
    organizationId,
    slug,
    adminEmail,
    managerEmail,
    workerEmail,
    fieldWorkerEmail,
    clientEmail,
    otherClientEmail,
    noWorkEmail,
    complaintIds: result.complaintIds,
    taskAssignmentIds: result.taskAssignmentIds
  };
}

async function removeFixture(organizationId: string): Promise<void> {
  await withOrganizationTransaction(organizationId, async (transaction) => {
    const attachments = await transaction.invoiceAttachment.findMany({
      where: { organizationId },
      select: { storageKey: true }
    });
    await removeBillingAttachments(attachments);
    await transaction.notification.deleteMany({ where: { organizationId } });
    await transaction.auditLog.deleteMany({ where: { organizationId } });
    await transaction.taskHistory.deleteMany({ where: { organizationId } });
    await transaction.invoiceItem.deleteMany({ where: { organizationId } });
    await transaction.invoiceAdjustment.deleteMany({ where: { organizationId } });
    await transaction.paymentRecord.deleteMany({ where: { organizationId } });
    await transaction.invoiceEmailLog.deleteMany({ where: { organizationId } });
    await transaction.invoice.deleteMany({ where: { organizationId } });
    await transaction.billingJobRun.deleteMany({ where: { organizationId } });
    await transaction.taskAssignment.deleteMany({ where: { organizationId } });
    await transaction.complaint.deleteMany({ where: { organizationId } });
    await transaction.clientProperty.deleteMany({ where: { organizationId } });
    await transaction.clientProfile.deleteMany({ where: { organizationId } });
    await transaction.employeeProfile.deleteMany({ where: { organizationId } });
    await transaction.servicePricing.deleteMany({ where: { organizationId } });
    await transaction.maintenanceService.deleteMany({ where: { organizationId } });
    await transaction.serviceCategory.deleteMany({ where: { organizationId } });
    await transaction.billingSettings.deleteMany({ where: { organizationId } });
    await transaction.refreshToken.deleteMany({ where: { organizationId } });
    await transaction.oneTimeToken.deleteMany({ where: { organizationId } });
    await transaction.user.deleteMany({ where: { organizationId } });
    await transaction.complaintCategory.deleteMany({ where: { organizationId } });
    await transaction.property.deleteMany({ where: { organizationId } });
    await transaction.role.deleteMany({ where: { organizationId } });
    await transaction.organization.deleteMany({ where: { id: organizationId } });
  });
}

describe.skipIf(!enabled)("monthly billing integration", () => {
  beforeAll(async () => {
    fixture = await createFixture();
    mailer.calls.length = 0;
    mailer.failNext = true;
  });

  afterAll(async () => {
    if (fixture) await removeFixture(fixture.organizationId);
  });

  it("previews and generates idempotent invoices, protects client data, and tracks finalization, PDF, email, payments, and schedule", async () => {
    const adminCookies = await login(fixture.adminEmail);
    const managerCookies = await login(fixture.managerEmail);
    const workerCookies = await login(fixture.workerEmail);
    const fieldWorkerCookies = await login(fixture.fieldWorkerEmail);
    const clientCookies = await login(fixture.clientEmail);
    const otherClientCookies = await login(fixture.otherClientEmail);
    const noWorkCookies = await login(fixture.noWorkEmail);

    const managerForbidden = await request(app).get("/api/admin/billing/invoices").set("Cookie", managerCookies);
    expect(managerForbidden.status).toBe(403);
    const workerForbidden = await request(app).get("/api/admin/billing/invoices").set("Cookie", workerCookies);
    expect(workerForbidden.status).toBe(403);
    const fieldWorkerForbidden = await request(app).get("/api/admin/billing/invoices").set("Cookie", fieldWorkerCookies);
    expect(fieldWorkerForbidden.status).toBe(403);

    const markedBillable = await request(app)
      .patch(`/api/admin/billing/completed-work/${fixture.complaintIds.firstBillable}`)
      .set("Origin", origin).set("Cookie", adminCookies)
      .send({ billable: true, maintenanceServiceId: serviceId, quantity: 1 });
    expect(markedBillable.status).toBe(200);

    const work = await request(app).get("/api/admin/billing/completed-work").set("Cookie", adminCookies);
    expect(work.status).toBe(200);
    expect(work.body.data.map((item: { id: string }) => item.id)).toContain(fixture.complaintIds.nonBillable);
    expect(work.body.data.map((item: { id: string }) => item.id)).not.toContain(fixture.complaintIds.incomplete);
    expect(work.body.data.map((item: { id: string }) => item.id)).not.toContain(fixture.complaintIds.unapproved);
    expect(work.body.data.map((item: { id: string }) => item.id)).not.toContain(fixture.complaintIds.cancelled);

    const preview = await request(app)
      .post("/api/admin/billing/invoices/preview").set("Origin", origin).set("Cookie", adminCookies)
      .send({ periodStart: "2026-12-01", periodEnd: "2026-12-31" });
    expect(preview.status).toBe(200);
    const clientPreview = preview.body.data.find((item: { clientEmail: string }) => item.clientEmail === fixture.clientEmail);
    expect(clientPreview).toMatchObject({ itemCount: 2, subtotal: "200.00", taxAmount: "19.00", discount: "10.00", total: "209.00" });
    const emptyPreview = preview.body.data.find((item: { clientEmail: string }) => item.clientEmail === fixture.otherClientEmail);
    expect(emptyPreview).toMatchObject({ itemCount: 1, subtotal: "100.00", total: "104.50" });
    const noWorkPreview = preview.body.data.find((item: { clientEmail: string }) => item.clientEmail === fixture.noWorkEmail);
    expect(noWorkPreview).toMatchObject({ itemCount: 0, subtotal: "0.00", total: "0.00" });

    const generated = await request(app)
      .post("/api/admin/billing/invoices/generate").set("Origin", origin).set("Cookie", adminCookies)
      .send({ periodStart: "2026-12-01", periodEnd: "2026-12-31" });
    expect(generated.status).toBe(201);
    expect(generated.body.data.created).toBe(2);
    const repeated = await request(app)
      .post("/api/admin/billing/invoices/generate").set("Origin", origin).set("Cookie", adminCookies)
      .send({ periodStart: "2026-12-01", periodEnd: "2026-12-31" });
    expect(repeated.status).toBe(201);
    expect(repeated.body.data.created).toBe(0);
    expect(repeated.body.data.regenerated).toBe(2);

    const invoicesResponse = await request(app).get("/api/admin/billing/invoices").set("Cookie", adminCookies);
    const invoiceRows = invoicesResponse.body.data as Array<{ id: string; clientProfile: { user: { email: string } } }>;
    const firstInvoice = invoiceRows
      .find((item) => item.clientProfile.user.email === fixture.clientEmail);
    const otherInvoice = invoiceRows
      .find((item) => item.clientProfile.user.email === fixture.otherClientEmail);
    expect(firstInvoice).toBeDefined();
    expect(otherInvoice).toBeDefined();
    if (!firstInvoice || !otherInvoice) throw new Error("Expected generated invoices.");

    const priceChanged = await request(app)
      .patch(`/api/admin/billing/services/${serviceId}`)
      .set("Origin", origin).set("Cookie", adminCookies)
      .send({ unitPrice: 150 });
    expect(priceChanged.status).toBe(200);
    const detail = await request(app)
      .get(`/api/admin/billing/invoices/${firstInvoice.id}`).set("Cookie", adminCookies);
    expect(detail.status).toBe(200);
    expect(detail.body.data.items).toHaveLength(2);
    expect(detail.body.data.items.every((item: { unitPrice: string }) => item.unitPrice === "100")).toBe(true);

    const ownInvoices = await request(app).get("/api/client/invoices").set("Cookie", clientCookies);
    expect(ownInvoices.status).toBe(200);
    expect(ownInvoices.body.data).toHaveLength(0);
    const privateRead = await request(app)
      .get(`/api/client/invoices/${otherInvoice.id}`).set("Cookie", clientCookies);
    expect(privateRead.status).toBe(404);
    const privatePdf = await request(app)
      .get(`/api/client/invoices/${otherInvoice.id}/pdf`).set("Cookie", clientCookies);
    expect(privatePdf.status).toBe(404);
    const reversePrivateRead = await request(app)
      .get(`/api/client/invoices/${firstInvoice.id}`).set("Cookie", otherClientCookies);
    expect(reversePrivateRead.status).toBe(404);
    const noWorkInvoices = await request(app).get("/api/client/invoices").set("Cookie", noWorkCookies);
    expect(noWorkInvoices.status).toBe(200);
    expect(noWorkInvoices.body.data).toHaveLength(0);

    const finalized = await request(app)
      .post(`/api/admin/billing/invoices/${firstInvoice.id}/issue`)
      .set("Origin", origin).set("Cookie", adminCookies).send({});
    expect(finalized.status).toBe(200);
    expect(finalized.body.data.emailStatus).toBe("FAILED");
    expect(mailer.calls).toHaveLength(1);
    expect(mailer.calls[0]?.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const duplicateIssue = await request(app)
      .post(`/api/admin/billing/invoices/${firstInvoice.id}/issue`)
      .set("Origin", origin).set("Cookie", adminCookies).send({});
    expect(duplicateIssue.status).toBe(409);
    expect(mailer.calls).toHaveLength(1);

    const clientPdf = await request(app)
      .get(`/api/client/invoices/${firstInvoice.id}/pdf`).set("Cookie", clientCookies);
    expect(clientPdf.status).toBe(200);
    expect(clientPdf.headers["content-type"]).toContain("application/pdf");

    const resend = await request(app)
      .post(`/api/admin/billing/invoices/${firstInvoice.id}/email/resend`)
      .set("Origin", origin).set("Cookie", adminCookies).send({});
    expect(resend.status).toBe(200);
    expect(resend.body.data.status).toBe("SENT");
    expect(mailer.calls).toHaveLength(2);

    const adjustment = await request(app)
      .post(`/api/admin/billing/invoices/${firstInvoice.id}/adjustments`)
      .set("Origin", origin).set("Cookie", adminCookies)
      .send({ type: "CREDIT", amount: 10, reason: "Approved service credit" });
    expect(adjustment.status).toBe(201);
    const payment = await request(app)
      .post(`/api/admin/billing/invoices/${firstInvoice.id}/payments`)
      .set("Origin", origin).set("Cookie", adminCookies)
      .send({ amount: 100, reference: "PAY-TEST-1" });
    expect(payment.status).toBe(201);
    expect(payment.body.data.status).toBe("PARTIALLY_PAID");
    const invoiceAdjustment = await request(app)
      .get(`/api/admin/billing/invoices/${firstInvoice.id}`).set("Cookie", adminCookies);
    expect(invoiceAdjustment.body.data.total).toBe("209");
    await withOrganizationTransaction(fixture.organizationId, async (transaction) => {
      await transaction.invoice.update({
        where: { id: firstInvoice.id },
        data: { dueAt: new Date("2026-12-01T00:00:00.000Z") }
      });
    });
    const overdueInvoices = await request(app)
      .get("/api/admin/billing/invoices?status=OVERDUE").set("Cookie", adminCookies);
    expect(overdueInvoices.status).toBe(200);
    expect(overdueInvoices.body.data.some((invoice: { id: string }) => invoice.id === firstInvoice.id)).toBe(true);

    const scheduleEnabled = await request(app)
      .patch("/api/admin/billing/settings").set("Origin", origin).set("Cookie", adminCookies)
      .send({ autoIssue: true, billingDay: 1, timeZone: "Asia/Karachi" });
    expect(scheduleEnabled.status).toBe(200);
    const scheduled = await createMonthlyInvoicesForOrganization(
      fixture.organizationId,
      new Date("2026-12-31T20:00:00.000Z")
    );
    expect(scheduled).toMatchObject({ created: 0, regenerated: 1, skippedFinalized: 1 });
    const scheduleRetry = await createMonthlyInvoicesForOrganization(
      fixture.organizationId,
      new Date("2026-12-31T20:10:00.000Z")
    );
    expect(scheduleRetry).toEqual({ skipped: "ALREADY_COMPLETED" });
  });

  it("creates, verifies, manually issues, and safely delivers a complaint bill", async () => {
    const adminCookies = await login(fixture.adminEmail);
    const managerCookies = await login(fixture.managerEmail);
    const workerCookies = await login(fixture.workerEmail);
    const fieldWorkerCookies = await login(fixture.fieldWorkerEmail);
    const clientCookies = await login(fixture.clientEmail);
    const otherClientCookies = await login(fixture.otherClientEmail);

    const enabledForBilling = await request(app)
      .patch(`/api/admin/billing/completed-work/${fixture.complaintIds.nonBillable}`)
      .set("Origin", origin).set("Cookie", adminCookies)
      .send({ billable: true, maintenanceServiceId: serviceId, quantity: 1 });
    expect(enabledForBilling.status).toBe(200);

    const fieldWorkerTasks = await request(app)
      .get("/api/billing/complaints").set("Cookie", fieldWorkerCookies);
    expect(fieldWorkerTasks.status).toBe(403);
    const tasks = await request(app)
      .get("/api/billing/complaints").set("Cookie", workerCookies);
    expect(tasks.status).toBe(200);
    expect(tasks.body.data.some((task: { id: string }) => task.id === fixture.taskAssignmentIds.nonBillable)).toBe(true);

    const incorrectPrice = await request(app)
      .post("/api/billing/bills").set("Origin", origin).set("Cookie", workerCookies)
      .send({
        complaintId: fixture.complaintIds.nonBillable,
        taskAssignmentId: fixture.taskAssignmentIds.nonBillable,
        billingMonth: "2026-12",
        items: [{
          chargeType: "SERVICE",
          description: "Pipe repair",
          category: "Maintenance",
          quantity: 1,
          unitPrice: 100,
          maintenanceServiceId: serviceId
        }],
        discount: 5,
        submitForVerification: false
      });
    expect(incorrectPrice.status).toBe(403);
      expect(incorrectPrice.body.error.code).toBe("BILL_DISCOUNT_FORBIDDEN");

    const draft = await request(app)
      .post("/api/billing/bills").set("Origin", origin).set("Cookie", workerCookies)
      .send({
        complaintId: fixture.complaintIds.nonBillable,
        taskAssignmentId: fixture.taskAssignmentIds.nonBillable,
        billingMonth: "2026-12",
        items: [
          {
            chargeType: "SERVICE",
            description: "Pipe repair",
            category: "Maintenance",
            quantity: 1,
            unitPrice: 100,
            maintenanceServiceId: serviceId
          },
          { chargeType: "LABOUR", description: "Labour", category: "Labour", quantity: 2, unitPrice: 30 },
          { chargeType: "MATERIAL", description: "Pipe fittings", category: "Materials", quantity: 1, unitPrice: 40 },
          { chargeType: "ADDITIONAL", description: "Callout", category: "Additional", quantity: 1, unitPrice: 20 }
        ],
        submitForVerification: false
      });
    expect(draft.status).toBe(201);
    const bill = draft.body.data as {
      id: string;
      total: string;
      taxAmount: string;
      discount: string;
      manualDiscount: string;
      status: string;
      attachments: Array<{ id: string }>;
    };
    expect(bill.status).toBe("DRAFT");
    expect(Number(bill.total)).toBe(231);
    expect(Number(bill.taxAmount)).toBe(21);
    expect(Number(bill.discount)).toBe(10);
    const editedDraft = await request(app)
      .patch(`/api/billing/bills/${bill.id}`)
      .set("Origin", origin).set("Cookie", adminCookies)
      .send({
        billingMonth: "2026-12",
        items: [
          {
            chargeType: "SERVICE",
            description: "Pipe repair",
            category: "Maintenance",
            quantity: 1,
            unitPrice: 100,
            maintenanceServiceId: serviceId
          },
          { chargeType: "LABOUR", description: "Labour", category: "Labour", quantity: 2, unitPrice: 30 },
          { chargeType: "MATERIAL", description: "Pipe fittings", category: "Materials", quantity: 1, unitPrice: 40 },
          { chargeType: "ADDITIONAL", description: "Callout", category: "Additional", quantity: 1, unitPrice: 20 }
        ],
        discount: 5,
        remarks: "Authorized draft discount"
      });
    expect(editedDraft.status).toBe(200);
    expect(Number(editedDraft.body.data.manualDiscount)).toBe(5);
    const duplicateBill = await request(app)
      .post("/api/billing/bills").set("Origin", origin).set("Cookie", workerCookies)
      .send({
        complaintId: fixture.complaintIds.nonBillable,
        taskAssignmentId: fixture.taskAssignmentIds.nonBillable,
        billingMonth: "2026-12",
        items: [{
          chargeType: "SERVICE",
          description: "Pipe repair",
          category: "Maintenance",
          quantity: 1,
          unitPrice: 150,
          maintenanceServiceId: serviceId
        }],
        submitForVerification: false
      });
    expect(duplicateBill.status).toBe(409);

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8n8AAAAASUVORK5CYII=",
      "base64"
    );
    const uploaded = await request(app)
      .post(`/api/billing/bills/${bill.id}/attachments`)
      .set("Origin", origin).set("Cookie", workerCookies)
      .attach("attachments", png, { filename: "repair-proof.png", contentType: "image/png" });
    expect(uploaded.status).toBe(201);
    const attachmentId = uploaded.body.data[0].id as string;
    const attachment = await request(app)
      .get(`/api/billing/bills/${bill.id}/attachments/${attachmentId}`)
      .set("Cookie", workerCookies);
    expect(attachment.status).toBe(200);
    expect(attachment.headers["content-type"]).toContain("image/png");
    const otherWorker = await request(app)
      .get(`/api/billing/bills/${bill.id}/attachments/${attachmentId}`)
      .set("Cookie", fieldWorkerCookies);
    expect(otherWorker.status).toBe(404);

    const submitted = await request(app)
      .post(`/api/billing/bills/${bill.id}/submit`)
      .set("Origin", origin).set("Cookie", workerCookies).send({});
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe("PENDING_VERIFICATION");

    const selfReview = await request(app)
      .post(`/api/billing/bills/${bill.id}/review`)
      .set("Origin", origin).set("Cookie", workerCookies)
      .send({ action: "APPROVE" });
    expect(selfReview.status).toBe(403);

    const reviewed = await request(app)
      .post(`/api/billing/bills/${bill.id}/review`)
      .set("Origin", origin).set("Cookie", managerCookies)
      .send({ action: "APPROVE" });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body.data.status).toBe("APPROVED");

    const clientProfile = await withOrganizationTransaction(fixture.organizationId, (transaction) =>
      transaction.clientProfile.findFirstOrThrow({
        where: { user: { email: fixture.clientEmail } },
        select: { id: true }
      })
    );
    const summaryBeforeIssue = await request(app)
      .get("/api/client/billing-summary").set("Cookie", clientCookies);
    expect(summaryBeforeIssue.status).toBe(200);
    mailer.failNext = true;
    const sent = await request(app)
      .post(`/api/billing/bills/${bill.id}/send`)
      .set("Origin", origin).set("Cookie", managerCookies)
      .send({ clientProfileId: clientProfile.id });
    expect(sent.status).toBe(200);
    expect(sent.body.data.status).toBe("APPROVED");
    expect(sent.body.data.emailStatus).toBe("FAILED");

    const duplicateSend = await request(app)
      .post(`/api/billing/bills/${bill.id}/send`)
      .set("Origin", origin).set("Cookie", managerCookies)
      .send({ clientProfileId: clientProfile.id });
    expect(duplicateSend.status).toBe(409);

    const clientBills = await request(app)
      .get("/api/client/invoices").set("Cookie", clientCookies);
    expect(clientBills.status).toBe(200);
    const clientBill = clientBills.body.data.find((invoice: { id: string }) => invoice.id === bill.id);
    expect(clientBill).toBeDefined();
    expect(clientBill.status).toBe("APPROVED");
    expect(clientBill.attachments).toBeUndefined();
    expect(clientBill.verificationHistory).toBeUndefined();
    expect(clientBill.emailLogs[0].recipient).toBeUndefined();
    const crossClientRead = await request(app)
      .get(`/api/client/invoices/${bill.id}`).set("Cookie", otherClientCookies);
    expect(crossClientRead.status).toBe(404);
    const summaryAfterFailedDelivery = await request(app)
      .get("/api/client/billing-summary").set("Cookie", clientCookies);
    expect(summaryAfterFailedDelivery.body.data.outstandingAmount).toBe(summaryBeforeIssue.body.data.outstandingAmount);
    expect(summaryAfterFailedDelivery.body.data.pendingPayments).toBe(summaryBeforeIssue.body.data.pendingPayments);

    const authorizedResend = await request(app)
      .post(`/api/billing/bills/${bill.id}/email/resend`)
      .set("Origin", origin).set("Cookie", managerCookies)
      .send({ confirmResend: true });
    expect(authorizedResend.status).toBe(200);
    expect(authorizedResend.body.data.status).toBe("SENT");
    expect(authorizedResend.body.data.invoiceStatus).toBe("ISSUED");
    mailer.failNext = true;
    const failedDuplicateResend = await request(app)
      .post(`/api/billing/bills/${bill.id}/email/resend`)
      .set("Origin", origin).set("Cookie", managerCookies)
      .send({ confirmResend: true });
    expect(failedDuplicateResend.status).toBe(200);
    expect(failedDuplicateResend.body.data.status).toBe("FAILED");
    expect(failedDuplicateResend.body.data.invoiceStatus).toBe("ISSUED");
    const audit = await withOrganizationTransaction(fixture.organizationId, (transaction) =>
      transaction.auditLog.findFirst({
        where: { entityId: bill.id, action: "INVOICE_EMAIL_RESEND_CONFIRMED" },
        select: { id: true }
      })
    );
    expect(audit).toBeDefined();
  });
});
