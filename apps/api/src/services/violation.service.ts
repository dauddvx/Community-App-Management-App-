import { randomUUID } from "node:crypto";
import {
  NotificationType,
  RoleCode,
  UserStatus,
  ViolationCategoryCode,
  ViolationFineStatus,
  ViolationAppealStatus,
  ViolationHistoryEventType,
  ViolationStatus,
  ViolationWarningStatus
} from "../generated/prisma/client.js";
import type { Prisma } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import { ApiError } from "../utils/api-error.js";
import {
  readPrivateImage,
  removePrivateImages,
  storePrivateImages
} from "./private-image-storage.service.js";
import type {
  AdminViolationListQuery,
  ClientViolationListQuery,
  CreateViolationInput,
  FieldWorkerCreateViolationInput,
  UpdateViolationStatusInput
} from "../validators/management.validator.js";

const defaultViolationCategories = [
  { code: "UNAUTHORIZED_PARKING", name: "Unauthorized Parking" },
  { code: "IMPROPER_WASTE_DISPOSAL", name: "Improper Waste Disposal" },
  { code: "NOISE_COMPLAINT", name: "Noise Violation" },
  { code: "UNAUTHORIZED_CONSTRUCTION", name: "Unauthorized Construction" },
  { code: "BLOCKING_COMMON_AREAS", name: "Blocking Common Areas" },
  { code: "PREMISES_POLICY", name: "Premises Policy" },
  { code: "PROPERTY_DAMAGE", name: "Property Damage" },
  { code: "SECURITY_CONCERN", name: "Security Concern" },
  { code: "COMMON_AREA_MISUSE", name: "Common Area Misuse" }
] as const;

const legacyCategoryByCode: Record<string, ViolationCategoryCode> = {
  UNAUTHORIZED_PARKING: ViolationCategoryCode.UNAUTHORIZED_PARKING,
  IMPROPER_WASTE_DISPOSAL: ViolationCategoryCode.IMPROPER_WASTE_DISPOSAL,
  NOISE_COMPLAINT: ViolationCategoryCode.NOISE_COMPLAINT,
  UNAUTHORIZED_CONSTRUCTION: ViolationCategoryCode.UNAUTHORIZED_CONSTRUCTION,
  BLOCKING_COMMON_AREAS: ViolationCategoryCode.BLOCKING_COMMON_AREAS,
  PREMISES_POLICY: ViolationCategoryCode.PREMISES_POLICY
};

const violationListSelect = {
  id: true,
  category: true,
  categoryId: true,
  categorySnapshot: true,
  title: true,
  status: true,
  issuedAt: true,
  dueAt: true,
  createdAt: true,
  clientProperty: {
    select: {
      property: { select: { id: true, code: true, name: true } },
      clientProfile: {
        select: { user: { select: { id: true, displayName: true, email: true } } }
      }
    }
  }
} as const;

function violationWhere(
  organizationId: string,
  query: AdminViolationListQuery
): Prisma.ViolationWhereInput {
  const search = query.search?.trim();
  return {
    organizationId,
    deletedAt: null,
    ...(query.status ? { status: query.status } : {}),
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(search
      ? {
          OR: [
            { title: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
            {
              clientProperty: {
                property: { name: { contains: search, mode: "insensitive" } }
              }
            },
            {
              clientProperty: {
                clientProfile: {
                  user: { displayName: { contains: search, mode: "insensitive" } }
                }
              }
            }
          ]
        }
      : {})
  };
}

export async function listAdminViolations(
  organizationId: string,
  query: AdminViolationListQuery
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const where = violationWhere(organizationId, query);
    const total = await transaction.violation.count({ where });
    const violations = await transaction.violation.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: violationListSelect
    });
    return {
      violations,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize)
      }
    };
  });
}

export async function listViolationOptions(organizationId: string, search?: string) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await ensureDefaultViolationCategories(transaction, organizationId);
    return transaction.clientProperty.findMany({
      where: {
        organizationId,
        clientProfile: { deletedAt: null, user: { status: UserStatus.ACTIVE, deletedAt: null } },
        property: { isActive: true, deletedAt: null },
        ...(search?.trim()
          ? {
              OR: [
                {
                  clientProfile: {
                    OR: [
                      { clientNumber: { contains: search.trim(), mode: "insensitive" as const } },
                      { user: { displayName: { contains: search.trim(), mode: "insensitive" as const } } },
                      { user: { email: { contains: search.trim(), mode: "insensitive" as const } } }
                    ]
                  }
                },
                {
                  property: {
                    OR: [
                      { name: { contains: search.trim(), mode: "insensitive" as const } },
                      { code: { contains: search.trim(), mode: "insensitive" as const } },
                      { addressLine1: { contains: search.trim(), mode: "insensitive" as const } },
                      { city: { contains: search.trim(), mode: "insensitive" as const } }
                    ]
                  }
                }
              ]
            }
          : {})
      },
      orderBy: [
        { clientProfile: { user: { displayName: "asc" } } },
        { property: { name: "asc" } }
      ],
      select: {
        id: true,
        clientProfile: {
          select: {
            clientNumber: true,
            user: { select: { id: true, displayName: true, email: true } }
          }
        },
        property: { select: { id: true, code: true, name: true, addressLine1: true, city: true } }
      },
      take: 100
    });
  });
}

async function ensureDefaultViolationCategories(
  transaction: Prisma.TransactionClient,
  organizationId: string
): Promise<void> {
  await transaction.violationCategory.createMany({
    data: defaultViolationCategories.map((category) => ({
      organizationId,
      ...category
    })),
    skipDuplicates: true
  });
}

async function assertActiveFieldWorker(organizationId: string, userId: string): Promise<void> {
  const employee = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.employeeProfile.findFirst({
      where: { organizationId, userId, isActive: true, deletedAt: null },
      select: { id: true }
    })
  );
  if (!employee) {
    throw new ApiError(403, "FORBIDDEN", "An active field worker profile is required.");
  }
}

export async function listViolationCategories(
  organizationId: string,
  includeInactive = true
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await ensureDefaultViolationCategories(transaction, organizationId);
    return transaction.violationCategory.findMany({
      where: { organizationId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      select: { id: true, code: true, name: true, description: true, isActive: true }
    });
  });
}

export async function createViolationCategory(
  organizationId: string,
  actorUserId: string,
  input: { name: string; description?: string | null }
) {
  try {
    return await withOrganizationTransaction(organizationId, async (transaction) => {
      const category = await transaction.violationCategory.create({
        data: {
          organizationId,
          code: `custom-${randomUUID()}`,
          name: input.name,
          description: input.description || null
        },
        select: { id: true, code: true, name: true, description: true, isActive: true }
      });
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId,
          action: "VIOLATION_CATEGORY_CREATED",
          entityType: "VIOLATION_CATEGORY",
          entityId: category.id,
          changes: { name: category.name, code: category.code }
        }
      });
      return category;
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new ApiError(409, "VIOLATION_CATEGORY_EXISTS", "A violation category with that name already exists.");
    }
    throw error;
  }
}

export async function updateViolationCategory(
  organizationId: string,
  actorUserId: string,
  categoryId: string,
  input: { name?: string; description?: string | null; isActive?: boolean }
) {
  try {
    return await withOrganizationTransaction(organizationId, async (transaction) => {
      const existing = await transaction.violationCategory.findFirst({
        where: { id: categoryId, organizationId },
        select: { id: true, name: true, isActive: true }
      });
      if (!existing) throw new ApiError(404, "VIOLATION_CATEGORY_NOT_FOUND", "The violation category was not found.");
      const category = await transaction.violationCategory.update({
        where: { id: existing.id },
        data: input,
        select: { id: true, code: true, name: true, description: true, isActive: true }
      });
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId,
          action: "VIOLATION_CATEGORY_UPDATED",
          entityType: "VIOLATION_CATEGORY",
          entityId: category.id,
          changes: { from: existing, to: input }
        }
      });
      return category;
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new ApiError(409, "VIOLATION_CATEGORY_EXISTS", "A violation category with that name already exists.");
    }
    throw error;
  }
}

export async function getViolationReporting(
  organizationId: string,
  input: { startDate?: string; endDate?: string }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const now = new Date();
    const start = input.startDate ? new Date(`${input.startDate}T00:00:00.000Z`) : null;
    const end = input.endDate ? new Date(`${input.endDate}T23:59:59.999Z`) : null;
    const violationWhere: Prisma.ViolationWhereInput = {
      organizationId,
      deletedAt: null,
      ...(start || end
        ? {
            createdAt: {
              ...(start ? { gte: start } : {}),
              ...(end ? { lte: end } : {})
            }
          }
        : {})
    };
    const violations = await transaction.violation.findMany({
      where: violationWhere,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        categorySnapshot: true,
        status: true,
        dueAt: true,
        createdAt: true,
        clientProperty: {
          select: {
            property: { select: { id: true, code: true, name: true } }
          }
        },
        warnings: { select: { id: true, status: true } },
        appeals: { select: { id: true, status: true } },
        fines: {
          select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            invoice: {
              select: {
                id: true,
                status: true,
                payments: { select: { amount: true } }
              }
            }
          }
        }
      }
    });

    const categoryCounts = new Map<string, number>();
    const statusCounts = new Map<string, number>();
    const propertyCounts = new Map<string, number>();
    const monthCounts = new Map<string, number>();
    let overdueCount = 0;
    let warningsCount = 0;
    let activeAppeals = 0;
    let finesProposed = 0;
    let finesApproved = 0;
    let fineAmountCents = 0;
    let collectedAmountCents = 0;

    for (const violation of violations) {
      categoryCounts.set(violation.categorySnapshot, (categoryCounts.get(violation.categorySnapshot) ?? 0) + 1);
      statusCounts.set(violation.status, (statusCounts.get(violation.status) ?? 0) + 1);
      const propertyName = `${violation.clientProperty.property.name} (${violation.clientProperty.property.code})`;
      propertyCounts.set(propertyName, (propertyCounts.get(propertyName) ?? 0) + 1);
      const month = violation.createdAt.toISOString().slice(0, 7);
      monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1);
      if (
        violation.dueAt &&
        violation.dueAt < now &&
        violation.status !== ViolationStatus.RESOLVED &&
        violation.status !== ViolationStatus.CLOSED
      ) overdueCount++;
      warningsCount += violation.warnings.length;
      activeAppeals += violation.appeals.filter((appeal) =>
        appeal.status === ViolationAppealStatus.SUBMITTED ||
        appeal.status === ViolationAppealStatus.UNDER_REVIEW
      ).length;
      finesProposed += violation.fines.length;
      for (const fine of violation.fines) {
        const amountCents = Math.round(Number(fine.amount.toString()) * 100);
        if (fine.status === ViolationFineStatus.APPROVED) {
          finesApproved++;
          fineAmountCents += amountCents;
        }
        if (fine.invoice) {
          collectedAmountCents += fine.invoice.payments.reduce(
            (sum, payment) => sum + Math.round(Number(payment.amount.toString()) * 100),
            0
          );
        }
      }
    }

    const asRows = (values: Map<string, number>) =>
      [...values.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));

    return {
      period: {
        startDate: start?.toISOString().slice(0, 10) ?? null,
        endDate: end?.toISOString().slice(0, 10) ?? null
      },
      totals: {
        violations: violations.length,
        overdue: overdueCount,
        warnings: warningsCount,
        activeAppeals,
        finesProposed,
        finesApproved,
        fineAmount: (fineAmountCents / 100).toFixed(2),
        collectedAmount: (collectedAmountCents / 100).toFixed(2),
        outstandingFineAmount: ((fineAmountCents - collectedAmountCents) / 100).toFixed(2)
      },
      categoryCounts: asRows(categoryCounts),
      statusCounts: asRows(statusCounts),
      propertyCounts: asRows(propertyCounts).slice(0, 10),
      monthlyCounts: [...monthCounts.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([month, count]) => ({ month, count })),
      currency: "PKR"
    };
  });
}

export async function createViolation(
  organizationId: string,
  actorUserId: string,
  input: CreateViolationInput | FieldWorkerCreateViolationInput,
  files: Express.Multer.File[],
  actorRole: RoleCode
) {
  const isFieldWorker = actorRole === RoleCode.FIELD_WORKER;
  if (isFieldWorker && files.length === 0) {
    throw new ApiError(400, "ATTACHMENTS_REQUIRED", "Attach at least one photograph to submit a violation report.");
  }
  const occurredAt = new Date(input.occurredAt);
  if (occurredAt > new Date()) {
    throw new ApiError(400, "INVALID_VIOLATION_DATE", "The violation occurrence date cannot be in the future.");
  }
  const dueAtInput = "dueAt" in input ? input.dueAt : undefined;
  const dueAt = dueAtInput ? new Date(dueAtInput) : null;
  const allowClientResponse = "allowClientResponse" in input ? input.allowClientResponse : false;
  if (dueAt && dueAt <= new Date()) {
    throw new ApiError(400, "INVALID_VIOLATION_DEADLINE", "The corrective action deadline must be in the future.");
  }
  const selected = await withOrganizationTransaction(organizationId, async (transaction) => {
    if (isFieldWorker) {
      const employee = await transaction.employeeProfile.findFirst({
        where: { organizationId, userId: actorUserId, isActive: true, deletedAt: null },
        select: { id: true }
      });
      if (!employee) throw new ApiError(403, "FORBIDDEN", "An active field worker profile is required to report violations.");
    }
    const [clientProperty, category] = await Promise.all([
      transaction.clientProperty.findFirst({
      where: {
        id: input.clientPropertyId,
        organizationId,
        clientProfile: { deletedAt: null, user: { status: UserStatus.ACTIVE, deletedAt: null } },
        property: { isActive: true, deletedAt: null }
      },
      select: {
        id: true,
        clientProfile: { select: { userId: true } }
      }
      }),
      transaction.violationCategory.findFirst({
        where: { id: input.categoryId, organizationId, isActive: true },
        select: { id: true, code: true, name: true }
      })
    ]);
    return { clientProperty, category };
  });
  if (!selected.clientProperty) {
    throw new ApiError(404, "CLIENT_PROPERTY_NOT_FOUND", "The selected client and property are not available.");
  }
  if (!selected.category) {
    throw new ApiError(400, "INVALID_VIOLATION_CATEGORY", "Select an active violation category.");
  }
  const selectedProperty = selected.clientProperty;
  const selectedCategory = selected.category;

  const violationId = randomUUID();
  const storedImages = await storePrivateImages(organizationId, "violations", violationId, files);
  try {
    return await withOrganizationTransaction(organizationId, async (transaction) => {
      const currentProperty = await transaction.clientProperty.findFirst({
        where: {
          id: selectedProperty.id,
          organizationId,
          clientProfile: { deletedAt: null, user: { status: UserStatus.ACTIVE, deletedAt: null } },
          property: { isActive: true, deletedAt: null }
        },
        select: { id: true, clientProfile: { select: { userId: true } } }
      });
      if (!currentProperty) {
        throw new ApiError(409, "CLIENT_PROPERTY_CHANGED", "The selected property is no longer available.");
      }
      const currentCategory = await transaction.violationCategory.findFirst({
        where: { id: selectedCategory.id, organizationId, isActive: true },
        select: { id: true, code: true, name: true }
      });
      if (!currentCategory) {
        throw new ApiError(409, "VIOLATION_CATEGORY_CHANGED", "The selected category is no longer active.");
      }
      const violation = await transaction.violation.create({
        data: {
          id: violationId,
          organizationId,
          clientPropertyId: currentProperty.id,
          reportedByUserId: actorUserId,
          category: legacyCategoryByCode[currentCategory.code] ?? ViolationCategoryCode.PREMISES_POLICY,
          categoryId: currentCategory.id,
          categorySnapshot: currentCategory.name,
          title: input.title,
          description: input.description,
          locationDescription: input.locationDescription,
          occurredAt,
          reporterRemarks: input.reporterRemarks || null,
          dueAt,
          allowClientResponse
        },
        select: {
          id: true,
          category: true,
          categoryId: true,
          categorySnapshot: true,
          title: true,
          status: true,
          dueAt: true,
          createdAt: true
        }
      });
      await transaction.violationHistory.create({
        data: {
          organizationId,
          violationId,
          actorUserId,
          eventType: ViolationHistoryEventType.REPORTED,
          toStatus: ViolationStatus.REPORTED,
          note: isFieldWorker ? "Violation report submitted for administrative review." : "Violation notice registered.",
          visibleToClient: true
        }
      });
      if (storedImages.length) {
        await transaction.violationAttachment.createMany({
          data: storedImages.map((image) => ({
            organizationId,
            violationId,
            uploadedByUserId: actorUserId,
            ...image
          }))
        });
      }
      if (isFieldWorker) {
        const administrators = await transaction.user.findMany({
          where: {
            organizationId,
            status: UserStatus.ACTIVE,
            deletedAt: null,
            role: { is: { code: { in: [RoleCode.ADMIN, RoleCode.MANAGER] } } }
          },
          select: { id: true }
        });
        if (administrators.length) {
          await transaction.notification.createMany({
            data: administrators.map((administrator) => ({
              organizationId,
              recipientUserId: administrator.id,
              type: NotificationType.VIOLATION_NOTICE,
              title: `New violation report: ${violation.title}`,
              body: "A field worker submitted a report for review.",
              resourceType: "VIOLATION",
              resourceId: violationId
            }))
          });
        }
      } else {
        await transaction.notification.create({
          data: {
            organizationId,
            recipientUserId: currentProperty.clientProfile.userId,
            type: NotificationType.VIOLATION_NOTICE,
            title: "New premises notice",
            body: `A notice has been registered: ${violation.title}`,
            resourceType: "VIOLATION",
            resourceId: violationId
          }
        });
      }
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId,
          action: isFieldWorker ? "VIOLATION_REPORTED" : "VIOLATION_REGISTERED",
          entityType: "VIOLATION",
          entityId: violationId,
          changes: {
            categoryId: currentCategory.id,
            categoryCode: currentCategory.code,
            clientPropertyId: currentProperty.id,
            dueAt,
            allowClientResponse
          }
        }
      });
      return violation;
    });
  } catch (error) {
    await removePrivateImages(storedImages);
    throw error;
  }
}

export async function getAdminViolation(organizationId: string, violationId: string) {
  const violation = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.violation.findFirst({
      where: { id: violationId, organizationId, deletedAt: null },
      select: {
        ...violationListSelect,
        description: true,
        locationDescription: true,
        occurredAt: true,
        reporterRemarks: true,
        allowClientResponse: true,
        resolvedAt: true,
        closedAt: true,
        reportedBy: { select: { displayName: true } },
        warnings: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            title: true,
            noticeText: true,
            dueAt: true,
            status: true,
            acknowledgedAt: true,
            voidedAt: true,
            createdAt: true,
            issuedBy: { select: { displayName: true } }
          }
        },
        fines: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            amount: true,
            currency: true,
            reason: true,
            status: true,
            dueAt: true,
            approvedAt: true,
            rejectedAt: true,
            rejectionReason: true,
            createdAt: true,
            invoice: { select: { id: true, status: true, invoiceNumber: true } },
            proposedBy: { select: { displayName: true } },
            approvedBy: { select: { displayName: true } }
          }
        },
        appeals: {
          orderBy: { submittedAt: "desc" },
          select: {
            id: true,
            reason: true,
            status: true,
            reviewNote: true,
            submittedAt: true,
            decidedAt: true,
            withdrawnAt: true,
            submittedBy: { select: { displayName: true } },
            reviewedBy: { select: { displayName: true } }
          }
        },
        attachments: {
          where: { deletedAt: null },
          orderBy: { createdAt: "asc" },
          select: { id: true, originalName: true, contentType: true, sizeBytes: true, createdAt: true }
        },
        history: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            eventType: true,
            fromStatus: true,
            toStatus: true,
            note: true,
            visibleToClient: true,
            createdAt: true,
            actor: { select: { displayName: true } }
          }
        }
      }
    })
  );
  if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation notice was not found.");
  return violation;
}

const allowedTransitions: Record<UpdateViolationStatusInput["status"], ViolationStatus[]> = {
  UNDER_REVIEW: [ViolationStatus.REPORTED],
  WARNING_ISSUED: [ViolationStatus.UNDER_REVIEW],
  ACTION_REQUIRED: [ViolationStatus.UNDER_REVIEW, ViolationStatus.WARNING_ISSUED, ViolationStatus.RESOLVED],
  RESOLVED: [ViolationStatus.UNDER_REVIEW, ViolationStatus.WARNING_ISSUED, ViolationStatus.ACTION_REQUIRED],
  CLOSED: [ViolationStatus.RESOLVED]
};

const eventByStatus: Record<UpdateViolationStatusInput["status"], ViolationHistoryEventType> = {
  UNDER_REVIEW: ViolationHistoryEventType.REVIEWED,
  WARNING_ISSUED: ViolationHistoryEventType.WARNING_ISSUED,
  ACTION_REQUIRED: ViolationHistoryEventType.ACTION_REQUIRED,
  RESOLVED: ViolationHistoryEventType.RESOLVED,
  CLOSED: ViolationHistoryEventType.CLOSED
};

export async function updateViolationStatus(
  organizationId: string,
  actorUserId: string,
  violationId: string,
  input: UpdateViolationStatusInput
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM violations
      WHERE organization_id = ${organizationId}::uuid AND id = ${violationId}::uuid
      FOR UPDATE
    `;
    const violation = await transaction.violation.findFirst({
      where: { id: violationId, organizationId, deletedAt: null },
      select: {
        id: true,
        title: true,
        status: true,
        dueAt: true,
        clientProperty: { select: { clientProfile: { select: { userId: true } } } }
      }
    });
    if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation notice was not found.");
    const nextStatus = input.status as ViolationStatus;
    if (!allowedTransitions[input.status].includes(violation.status)) {
      throw new ApiError(409, "INVALID_VIOLATION_TRANSITION", "The violation cannot transition to the requested status.");
    }
    const dueAt = input.dueAt ? new Date(input.dueAt) : violation.dueAt;
    if (input.dueAt && dueAt && dueAt <= new Date()) {
      throw new ApiError(400, "INVALID_VIOLATION_DEADLINE", "The corrective action deadline must be in the future.");
    }
    const now = new Date();
    const updated = await transaction.violation.update({
      where: { id: violation.id },
      data: {
        status: nextStatus,
        ...(input.status === "WARNING_ISSUED" ? { issuedAt: now } : {}),
        ...(input.dueAt ? { dueAt } : {}),
        ...(input.status === "RESOLVED" ? { resolvedAt: now } : {}),
        ...(input.status === "CLOSED" ? { closedAt: now } : {}),
        ...(input.status === "ACTION_REQUIRED" ? { resolvedAt: null, closedAt: null } : {})
      },
      select: { id: true, status: true, issuedAt: true, dueAt: true, resolvedAt: true, closedAt: true }
    });
    await transaction.violationHistory.create({
      data: {
        organizationId,
        violationId,
        actorUserId,
        eventType: eventByStatus[input.status],
        fromStatus: violation.status,
        toStatus: nextStatus,
        note: input.note?.trim() || null,
        visibleToClient: true
      }
    });
    await transaction.notification.create({
      data: {
        organizationId,
        recipientUserId: violation.clientProperty.clientProfile.userId,
        type: NotificationType.VIOLATION_NOTICE,
        title: `Violation update: ${violation.title}`,
        body: `The notice status is now ${nextStatus.replaceAll("_", " ").toLowerCase()}.`,
        resourceType: "VIOLATION",
        resourceId: violationId
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "VIOLATION_STATUS_CHANGED",
        entityType: "VIOLATION",
        entityId: violationId,
        changes: { from: violation.status, to: nextStatus, dueAt }
      }
    });
    return updated;
  });
}

export async function addViolationAdministrativeRemark(
  organizationId: string,
  actorUserId: string,
  violationId: string,
  note: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const violation = await transaction.violation.findFirst({
      where: { id: violationId, organizationId, deletedAt: null },
      select: { id: true, status: true }
    });
    if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation notice was not found.");
    const history = await transaction.violationHistory.create({
      data: {
        organizationId,
        violationId,
        actorUserId,
        eventType: ViolationHistoryEventType.ADMIN_REMARK,
        fromStatus: violation.status,
        toStatus: violation.status,
        note,
        visibleToClient: false
      },
      select: { id: true, note: true, createdAt: true }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "VIOLATION_ADMIN_REMARK_ADDED",
        entityType: "VIOLATION",
        entityId: violationId
      }
    });
    return history;
  });
}

export async function listClientViolations(
  organizationId: string,
  userId: string,
  query: ClientViolationListQuery
) {
  const where: Prisma.ViolationWhereInput = {
    organizationId,
    deletedAt: null,
    clientProperty: { clientProfile: { userId, deletedAt: null } }
  };
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const total = await transaction.violation.count({ where });
    const violations = await transaction.violation.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: violationListSelect
    });
    return {
      violations,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize)
      }
    };
  });
}

export async function listFieldWorkerViolations(
  organizationId: string,
  userId: string,
  query: { status?: ViolationStatus; page: number; pageSize: number }
) {
  await assertActiveFieldWorker(organizationId, userId);
  const where: Prisma.ViolationWhereInput = {
    organizationId,
    reportedByUserId: userId,
    deletedAt: null,
    ...(query.status ? { status: query.status } : {})
  };
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const total = await transaction.violation.count({ where });
    const violations = await transaction.violation.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: violationListSelect
    });
    return {
      violations,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize)
      }
    };
  });
}

export async function listFieldWorkerViolationOptions(
  organizationId: string,
  userId: string,
  search?: string
) {
  await assertActiveFieldWorker(organizationId, userId);
  const [clientProperties, categories] = await Promise.all([
    listViolationOptions(organizationId, search),
    listViolationCategories(organizationId, false)
  ]);
  return { clientProperties, categories };
}

export async function issueViolationWarning(
  organizationId: string,
  actorUserId: string,
  violationId: string,
  input: { title: string; noticeText: string; dueAt?: string }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM violations
      WHERE organization_id = ${organizationId}::uuid AND id = ${violationId}::uuid
      FOR UPDATE
    `;
    const violation = await transaction.violation.findFirst({
      where: { id: violationId, organizationId, deletedAt: null },
      select: {
        id: true,
        title: true,
        status: true,
        clientProperty: { select: { clientProfile: { select: { userId: true } } } }
      }
    });
    if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation notice was not found.");
    if (violation.status === ViolationStatus.CLOSED) {
      throw new ApiError(409, "VIOLATION_CLOSED", "A warning cannot be issued for a closed violation.");
    }
    const dueAt = input.dueAt ? new Date(input.dueAt) : null;
    if (dueAt && dueAt <= new Date()) {
      throw new ApiError(400, "INVALID_WARNING_DEADLINE", "The warning deadline must be in the future.");
    }
    const warning = await transaction.violationWarning.create({
      data: {
        organizationId,
        violationId,
        issuedByUserId: actorUserId,
        title: input.title,
        noticeText: input.noticeText,
        dueAt
      },
      select: {
        id: true,
        title: true,
        noticeText: true,
        dueAt: true,
        status: true,
        createdAt: true
      }
    });
    await transaction.violation.update({
      where: { id: violation.id },
      data: { status: ViolationStatus.WARNING_ISSUED, issuedAt: new Date() }
    });
    await transaction.violationHistory.create({
      data: {
        organizationId,
        violationId,
        actorUserId,
        eventType: ViolationHistoryEventType.WARNING_ISSUED,
        fromStatus: violation.status,
        toStatus: ViolationStatus.WARNING_ISSUED,
        note: input.title,
        visibleToClient: true
      }
    });
    await transaction.notification.create({
      data: {
        organizationId,
        recipientUserId: violation.clientProperty.clientProfile.userId,
        type: NotificationType.VIOLATION_NOTICE,
        title: `Formal warning: ${violation.title}`,
        body: input.title,
        resourceType: "VIOLATION",
        resourceId: violationId
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "VIOLATION_WARNING_ISSUED",
        entityType: "VIOLATION",
        entityId: violationId,
        changes: { warningId: warning.id, dueAt }
      }
    });
    return warning;
  });
}

export async function acknowledgeViolationWarning(
  organizationId: string,
  userId: string,
  violationId: string,
  warningId: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const warning = await transaction.violationWarning.findFirst({
      where: {
        id: warningId,
        violationId,
        organizationId,
        status: ViolationWarningStatus.ACTIVE,
        violation: {
          deletedAt: null,
          clientProperty: { clientProfile: { userId, deletedAt: null } }
        }
      },
      select: { id: true, status: true }
    });
    if (!warning) throw new ApiError(404, "VIOLATION_WARNING_NOT_FOUND", "The active warning was not found.");
    const acknowledged = await transaction.violationWarning.update({
      where: { id: warning.id },
      data: { status: ViolationWarningStatus.ACKNOWLEDGED, acknowledgedAt: new Date() },
      select: { id: true, status: true, acknowledgedAt: true }
    });
    await transaction.violationHistory.create({
      data: {
        organizationId,
        violationId,
        actorUserId: userId,
        eventType: ViolationHistoryEventType.CLIENT_RESPONSE,
        toStatus: ViolationStatus.WARNING_ISSUED,
        note: "The client acknowledged the formal warning.",
        visibleToClient: true
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "VIOLATION_WARNING_ACKNOWLEDGED",
        entityType: "VIOLATION",
        entityId: violationId,
        changes: { warningId }
      }
    });
    return acknowledged;
  });
}

export async function proposeViolationFine(
  organizationId: string,
  actorUserId: string,
  violationId: string,
  input: { amount: number; currency: string; reason: string; dueAt?: string }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const violation = await transaction.violation.findFirst({
      where: { id: violationId, organizationId, deletedAt: null },
      select: { id: true, title: true, status: true }
    });
    if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation notice was not found.");
    if (violation.status === ViolationStatus.CLOSED) {
      throw new ApiError(409, "VIOLATION_CLOSED", "A fine cannot be proposed for a closed violation.");
    }
    const dueAt = input.dueAt ? new Date(input.dueAt) : null;
    if (dueAt && dueAt <= new Date()) {
      throw new ApiError(400, "INVALID_FINE_DEADLINE", "The fine deadline must be in the future.");
    }
    const existing = await transaction.violationFine.findUnique({
      where: { organizationId_violationId: { organizationId, violationId } },
      select: { id: true, status: true }
    });
    if (existing) throw new ApiError(409, "VIOLATION_FINE_EXISTS", "A fine has already been proposed for this violation.");
    const fine = await transaction.violationFine.create({
      data: {
        organizationId,
        violationId,
        proposedByUserId: actorUserId,
        amount: input.amount,
        currency: input.currency,
        reason: input.reason,
        dueAt
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        reason: true,
        status: true,
        dueAt: true,
        createdAt: true
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "VIOLATION_FINE_PROPOSED",
        entityType: "VIOLATION",
        entityId: violationId,
        changes: { fineId: fine.id, amount: input.amount, currency: input.currency, dueAt }
      }
    });
    return fine;
  });
}

export async function decideViolationFine(
  organizationId: string,
  actorUserId: string,
  role: RoleCode,
  violationId: string,
  fineId: string,
  input: { decision: "APPROVE" | "REJECT"; rejectionReason?: string }
) {
  if (role !== RoleCode.ADMIN) {
    throw new ApiError(403, "FORBIDDEN", "Only administrators can approve or reject violation fines.");
  }
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const fine = await transaction.violationFine.findFirst({
      where: {
        id: fineId,
        violationId,
        organizationId,
        status: ViolationFineStatus.PENDING_APPROVAL
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        reason: true,
        violation: {
          select: {
            title: true,
            clientProperty: { select: { clientProfile: { select: { userId: true } } } }
          }
        }
      }
    });
    if (!fine) throw new ApiError(404, "VIOLATION_FINE_NOT_FOUND", "The pending fine was not found.");
    const now = new Date();
    const approved = input.decision === "APPROVE";
    const decided = await transaction.violationFine.update({
      where: { id: fine.id },
      data: approved
        ? { status: ViolationFineStatus.APPROVED, approvedByUserId: actorUserId, approvedAt: now }
        : {
            status: ViolationFineStatus.REJECTED,
            approvedByUserId: actorUserId,
            rejectedAt: now,
            rejectionReason: input.rejectionReason
          },
      select: {
        id: true,
        amount: true,
        currency: true,
        reason: true,
        status: true,
        approvedAt: true,
        rejectedAt: true,
        rejectionReason: true
      }
    });
    await transaction.notification.create({
      data: {
        organizationId,
        recipientUserId: fine.violation.clientProperty.clientProfile.userId,
        type: NotificationType.VIOLATION_NOTICE,
        title: approved ? `Fine approved: ${fine.violation.title}` : `Fine proposal rejected: ${fine.violation.title}`,
        body: approved
          ? `A fine of ${fine.currency} ${Number(fine.amount).toFixed(2)} was approved.`
          : input.rejectionReason || "The proposed fine was rejected.",
        resourceType: "VIOLATION",
        resourceId: violationId
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: approved ? "VIOLATION_FINE_APPROVED" : "VIOLATION_FINE_REJECTED",
        entityType: "VIOLATION",
        entityId: violationId,
        changes: { fineId: fine.id, decision: input.decision, rejectionReason: input.rejectionReason }
      }
    });
    return decided;
  });
}

export async function getClientViolation(
  organizationId: string,
  userId: string,
  violationId: string
) {
  const violation = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.violation.findFirst({
      where: {
        id: violationId,
        organizationId,
        deletedAt: null,
        clientProperty: { clientProfile: { userId, deletedAt: null } }
      },
      select: {
        ...violationListSelect,
        description: true,
        locationDescription: true,
        occurredAt: true,
        reporterRemarks: true,
        allowClientResponse: true,
        resolvedAt: true,
        closedAt: true,
        warnings: {
          orderBy: { createdAt: "desc" },
          select: { id: true, title: true, noticeText: true, dueAt: true, status: true, acknowledgedAt: true, createdAt: true }
        },
        fines: {
          orderBy: { createdAt: "desc" },
          select: { id: true, amount: true, currency: true, reason: true, status: true, dueAt: true, approvedAt: true, rejectedAt: true, rejectionReason: true, createdAt: true, invoice: { select: { id: true, status: true, invoiceNumber: true } } }
        },
        appeals: {
          orderBy: { submittedAt: "desc" },
          select: { id: true, reason: true, status: true, reviewNote: true, submittedAt: true, decidedAt: true, withdrawnAt: true }
        },
        attachments: {
          where: { deletedAt: null },
          orderBy: { createdAt: "asc" },
          select: { id: true, originalName: true, contentType: true, sizeBytes: true, createdAt: true }
        },
        history: {
          where: { visibleToClient: true },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            eventType: true,
            fromStatus: true,
            toStatus: true,
            note: true,
            createdAt: true,
            actor: { select: { displayName: true } }
          }
        }
      }
    })
  );
  if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation notice was not found.");
  return violation;
}

export async function getFieldWorkerViolation(
  organizationId: string,
  userId: string,
  violationId: string
) {
  await assertActiveFieldWorker(organizationId, userId);
  const violation = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.violation.findFirst({
      where: {
        id: violationId,
        organizationId,
        reportedByUserId: userId,
        deletedAt: null
      },
      select: {
        ...violationListSelect,
        description: true,
        locationDescription: true,
        occurredAt: true,
        reporterRemarks: true,
        allowClientResponse: true,
        resolvedAt: true,
        closedAt: true,
        warnings: {
          orderBy: { createdAt: "desc" },
          select: { id: true, title: true, noticeText: true, dueAt: true, status: true, acknowledgedAt: true, createdAt: true }
        },
        fines: {
          orderBy: { createdAt: "desc" },
          select: { id: true, amount: true, currency: true, reason: true, status: true, dueAt: true, approvedAt: true, rejectedAt: true, rejectionReason: true, createdAt: true, invoice: { select: { id: true, status: true, invoiceNumber: true } } }
        },
        appeals: {
          orderBy: { submittedAt: "desc" },
          select: { id: true, reason: true, status: true, reviewNote: true, submittedAt: true, decidedAt: true, withdrawnAt: true }
        },
        attachments: {
          where: { deletedAt: null },
          orderBy: { createdAt: "asc" },
          select: { id: true, originalName: true, contentType: true, sizeBytes: true, createdAt: true }
        },
        history: {
          where: { visibleToClient: true },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            eventType: true,
            fromStatus: true,
            toStatus: true,
            note: true,
            createdAt: true,
            actor: { select: { displayName: true } }
          }
        }
      }
    })
  );
  if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation report was not found.");
  return violation;
}

export async function submitViolationAppeal(
  organizationId: string,
  userId: string,
  violationId: string,
  reason: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const violation = await transaction.violation.findFirst({
      where: {
        id: violationId,
        organizationId,
        deletedAt: null,
        clientProperty: { clientProfile: { userId, deletedAt: null } }
      },
      select: { id: true, title: true, status: true }
    });
    if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation notice was not found.");
    if (violation.status === ViolationStatus.CLOSED) {
      throw new ApiError(409, "VIOLATION_CLOSED", "A closed violation cannot be appealed.");
    }
    const existing = await transaction.violationAppeal.findFirst({
      where: {
        organizationId,
        violationId,
        status: { in: [ViolationAppealStatus.SUBMITTED, ViolationAppealStatus.UNDER_REVIEW] }
      },
      select: { id: true }
    });
    if (existing) throw new ApiError(409, "VIOLATION_APPEAL_EXISTS", "An active appeal already exists for this notice.");

    const appeal = await transaction.violationAppeal.create({
      data: {
        organizationId,
        violationId,
        submittedByUserId: userId,
        reason
      },
      select: { id: true, reason: true, status: true, submittedAt: true }
    });
    await transaction.violationHistory.create({
      data: {
        organizationId,
        violationId,
        actorUserId: userId,
        eventType: ViolationHistoryEventType.CLIENT_RESPONSE,
        toStatus: violation.status,
        note: "The client submitted an appeal.",
        visibleToClient: true
      }
    });
    const administrators = await transaction.user.findMany({
      where: {
        organizationId,
        status: UserStatus.ACTIVE,
        deletedAt: null,
        role: { is: { code: { in: [RoleCode.ADMIN, RoleCode.MANAGER] } } }
      },
      select: { id: true }
    });
    if (administrators.length) {
      await transaction.notification.createMany({
        data: administrators.map((administrator) => ({
          organizationId,
          recipientUserId: administrator.id,
          type: NotificationType.VIOLATION_NOTICE,
          title: `Appeal submitted: ${violation.title}`,
          body: "A client submitted an appeal for review.",
          resourceType: "VIOLATION",
          resourceId: violationId
        }))
      });
    }
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "VIOLATION_APPEAL_SUBMITTED",
        entityType: "VIOLATION",
        entityId: violationId,
        changes: { appealId: appeal.id }
      }
    });
    return appeal;
  });
}

export async function reviewViolationAppeal(
  organizationId: string,
  actorUserId: string,
  violationId: string,
  appealId: string,
  input: { status: "UNDER_REVIEW" | "ACCEPTED" | "REJECTED"; reviewNote?: string }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const appeal = await transaction.violationAppeal.findFirst({
      where: {
        id: appealId,
        violationId,
        organizationId,
        status: { in: [ViolationAppealStatus.SUBMITTED, ViolationAppealStatus.UNDER_REVIEW] }
      },
      select: {
        id: true,
        status: true,
        submittedByUserId: true,
        violation: { select: { id: true, title: true, status: true } }
      }
    });
    if (!appeal) throw new ApiError(404, "VIOLATION_APPEAL_NOT_FOUND", "The active appeal was not found.");
    const now = new Date();
    const status =
      input.status === "UNDER_REVIEW"
        ? ViolationAppealStatus.UNDER_REVIEW
        : input.status === "ACCEPTED"
          ? ViolationAppealStatus.ACCEPTED
          : ViolationAppealStatus.REJECTED;
    const reviewed = await transaction.violationAppeal.update({
      where: { id: appeal.id },
      data: {
        status,
        reviewNote: input.reviewNote || null,
        reviewedByUserId: actorUserId,
        ...(status === ViolationAppealStatus.ACCEPTED || status === ViolationAppealStatus.REJECTED
          ? { decidedAt: now }
          : {})
      },
      select: { id: true, status: true, reviewNote: true, submittedAt: true, decidedAt: true }
    });
    await transaction.violationHistory.create({
      data: {
        organizationId,
        violationId,
        actorUserId,
        eventType:
          status === ViolationAppealStatus.ACCEPTED
            ? ViolationHistoryEventType.RESOLVED
            : ViolationHistoryEventType.ADMIN_REMARK,
        fromStatus: appeal.violation.status,
        toStatus: appeal.violation.status,
        note: input.reviewNote || `Appeal ${status.toLowerCase().replaceAll("_", " ")}.`,
        visibleToClient: true
      }
    });
    await transaction.notification.create({
      data: {
        organizationId,
        recipientUserId: appeal.submittedByUserId,
        type: NotificationType.VIOLATION_NOTICE,
        title: `Appeal update: ${appeal.violation.title}`,
        body: `Your appeal is now ${status.toLowerCase().replaceAll("_", " ")}.`,
        resourceType: "VIOLATION",
        resourceId: violationId
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "VIOLATION_APPEAL_REVIEWED",
        entityType: "VIOLATION",
        entityId: violationId,
        changes: { appealId: appeal.id, status, reviewNote: input.reviewNote }
      }
    });
    return reviewed;
  });
}

export async function respondToViolation(
  organizationId: string,
  userId: string,
  violationId: string,
  response: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM violations
      WHERE organization_id = ${organizationId}::uuid AND id = ${violationId}::uuid
      FOR UPDATE
    `;
    const violation = await transaction.violation.findFirst({
      where: {
        id: violationId,
        organizationId,
        deletedAt: null,
        clientProperty: { clientProfile: { userId, deletedAt: null } }
      },
      select: { id: true, title: true, status: true, allowClientResponse: true }
    });
    if (!violation) throw new ApiError(404, "VIOLATION_NOT_FOUND", "The violation notice was not found.");
    if (!violation.allowClientResponse || violation.status === ViolationStatus.CLOSED) {
      throw new ApiError(409, "VIOLATION_RESPONSE_DISABLED", "A response is not enabled for this notice.");
    }
    const history = await transaction.violationHistory.create({
      data: {
        organizationId,
        violationId,
        actorUserId: userId,
        eventType: ViolationHistoryEventType.CLIENT_RESPONSE,
        fromStatus: violation.status,
        toStatus: violation.status,
        note: response,
        visibleToClient: true
      },
      select: { id: true, note: true, createdAt: true }
    });
    const administrators = await transaction.user.findMany({
      where: {
        organizationId,
        status: UserStatus.ACTIVE,
        deletedAt: null,
        role: { is: { code: { in: [RoleCode.ADMIN, RoleCode.MANAGER] } } }
      },
      select: { id: true }
    });
    if (administrators.length) {
      await transaction.notification.createMany({
        data: administrators.map((admin) => ({
          organizationId,
          recipientUserId: admin.id,
          type: NotificationType.VIOLATION_NOTICE,
          title: `Client response: ${violation.title}`,
          body: "A client has responded to a premises notice.",
          resourceType: "VIOLATION",
          resourceId: violationId
        }))
      });
    }

    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "VIOLATION_CLIENT_RESPONSE_ADDED",
        entityType: "VIOLATION",
        entityId: violationId
      }
    });
    return history;
  });
}

export async function getViolationEvidence(
  organizationId: string,
  userId: string,
  role: RoleCode,
  violationId: string,
  attachmentId: string
) {
  if (
    role !== RoleCode.ADMIN &&
    role !== RoleCode.MANAGER &&
    role !== RoleCode.CLIENT &&
    role !== RoleCode.FIELD_WORKER
  ) {
    throw new ApiError(403, "FORBIDDEN", "You cannot access violation evidence.");
  }
  const attachment = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.violationAttachment.findFirst({
      where: {
        id: attachmentId,
        violationId,
        organizationId,
        deletedAt: null,
        violation: {
          deletedAt: null,
          ...(role === RoleCode.CLIENT
            ? { clientProperty: { clientProfile: { userId, deletedAt: null } } }
            : role === RoleCode.FIELD_WORKER ? { reportedByUserId: userId } : {})
        }
      },
      select: { storageKey: true, contentType: true }
    })
  );
  if (!attachment) {
    throw new ApiError(404, "ATTACHMENT_NOT_FOUND", "The violation evidence was not found.");
  }
  const image = await readPrivateImage(attachment.storageKey, attachment.contentType);
  return { ...image, contentType: attachment.contentType };
}
