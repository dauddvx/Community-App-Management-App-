import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { DEFAULT_ORGANIZATION } from "@cmp/contracts";
import {
  OneTimeTokenPurpose,
  RoleCode,
  UserStatus
} from "../generated/prisma/client.js";
import type { Prisma } from "../generated/prisma/client.js";
import { getPrimaryWebOrigin } from "../config/origins.js";
import { env } from "../config/env.js";
import { prisma, withOrganizationTransaction } from "../config/prisma.js";
import { ensureEmailConfigured, isEmailConfigured, sendActionEmail } from "./email.service.js";
import { ApiError } from "../utils/api-error.js";
import { getEffectivePermissionsInTransaction } from "./permission.service.js";
import {
  createAccessToken,
  createOpaqueToken,
  createRefreshToken,
  hashToken,
  verifyRefreshToken
} from "../utils/auth-token.js";
import type {
  ActivateAccountInput,
  ChangeCurrentPasswordInput,
  EmailActionInput,
  LoginInput,
  RegisterClientInput,
  RequestEmailChangeInput,
  ResetPasswordInput,
  UpdateCurrentProfileInput,
  VerifyEmailChangeInput
} from "../validators/auth.validator.js";

const BCRYPT_COST = 12;
const ACTION_TOKEN_TTL_MS = 60 * 60 * 1000;
const ACTIVATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

type SessionUser = {
  id: string;
  organizationId: string;
  email: string;
  username: string | null;
  displayName: string;
  phone: string | null;
  isOriginalSuperAdmin: boolean;
  authVersion: number;
  status: UserStatus;
  role: { code: RoleCode };
};

export interface AuthSession {
  user: {
    id: string;
    organizationId: string;
    email: string;
    username: string | null;
    displayName: string;
    phone: string | null;
    isOriginalSuperAdmin: boolean;
    role: RoleCode;
    status: UserStatus;
    permissions: string[];
  };
  accessToken: string;
  refreshToken: string;
}

let dummyPasswordHash: Promise<string> | undefined;

function getDummyPasswordHash(): Promise<string> {
  if (dummyPasswordHash) return dummyPasswordHash;
  const hash = bcrypt.hash(createOpaqueToken(), BCRYPT_COST);
  dummyPasswordHash = hash;
  return hash;
}

function invalidCredentials(): ApiError {
  return new ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
}

function invalidActionToken(): ApiError {
  return new ApiError(400, "INVALID_OR_EXPIRED_ACTION_TOKEN", "The action link is invalid or expired.");
}

function actionUrl(path: "/activate" | "/reset-password", organizationSlug: string, token: string): string {
  const url = new URL(path, getPrimaryWebOrigin());
  url.hash = new URLSearchParams({ organizationSlug, token }).toString();
  return url.toString();
}

function emailChangeUrl(organizationSlug: string, token: string): string {
  const url = new URL("/verify-email-change", getPrimaryWebOrigin());
  url.hash = new URLSearchParams({ organizationSlug, token }).toString();
  return url.toString();
}

async function resolveOrganizationId(slug: string): Promise<string> {
  if (!prisma) {
    throw new ApiError(503, "DATABASE_NOT_CONFIGURED", "Database is not configured.");
  }
  const tenant = await prisma.tenantDirectory.findUnique({
    where: { slug: slug.toLowerCase() },
    select: { organizationId: true }
  });
  if (!tenant) {
    throw new ApiError(404, "ORGANIZATION_NOT_FOUND", "The organization was not found.");
  }
  return tenant.organizationId;
}

async function resolveDefaultOrganization(): Promise<{ id: string; slug: string }> {
  if (!prisma) {
    throw new ApiError(503, "DATABASE_NOT_CONFIGURED", "Database is not configured.");
  }
  const tenant = await prisma.tenantDirectory.findUnique({
    where: { slug: DEFAULT_ORGANIZATION.slug },
    select: { organizationId: true }
  });
  if (!tenant) {
    throw new ApiError(
      503,
      "DEFAULT_ORGANIZATION_NOT_CONFIGURED",
      "Client registration is temporarily unavailable."
    );
  }
  const organization = await withOrganizationTransaction(tenant.organizationId, (transaction) =>
    transaction.organization.findFirst({
      where: { id: tenant.organizationId, deletedAt: null },
      select: { id: true, slug: true }
    })
  );
  if (!organization) {
    throw new ApiError(
      503,
      "DEFAULT_ORGANIZATION_NOT_CONFIGURED",
      "Client registration is temporarily unavailable."
    );
  }
  return organization;
}

async function createSession(
  transaction: Prisma.TransactionClient,
  user: SessionUser
): Promise<AuthSession> {
  const permissions = await getEffectivePermissionsInTransaction(transaction, {
    userId: user.id,
    organizationId: user.organizationId,
    role: user.role.code,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    phone: user.phone,
    isOriginalSuperAdmin: user.isOriginalSuperAdmin,
    status: user.status
  });
  const familyId = randomUUID();
  const [accessToken, refresh] = await Promise.all([
    createAccessToken(user.id, user.organizationId, user.authVersion, familyId),
    createRefreshToken(user.id, user.organizationId, familyId, user.authVersion)
  ]);
  await transaction.refreshToken.create({
    data: {
      organizationId: user.organizationId,
      userId: user.id,
      tokenFamilyId: familyId,
      tokenHash: hashToken(refresh.token),
      expiresAt: refresh.expiresAt
    }
  });
  return {
    user: {
      id: user.id,
      organizationId: user.organizationId,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      phone: user.phone,
      isOriginalSuperAdmin: user.isOriginalSuperAdmin,
      role: user.role.code,
      status: user.status,
      permissions: [...permissions].sort()
    },
    accessToken,
    refreshToken: refresh.token
  };
}

async function issueOneTimeToken(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  purpose: OneTimeTokenPurpose,
  expiresAt: Date
): Promise<string> {
  const rawToken = createOpaqueToken();
  const now = new Date();
  await transaction.$queryRaw`
    SELECT id
    FROM users
    WHERE organization_id = ${organizationId}::uuid AND id = ${userId}::uuid
    FOR UPDATE
  `;
  await transaction.oneTimeToken.updateMany({
    where: { organizationId, userId, purpose, consumedAt: null },
    data: { consumedAt: now }
  });
  await transaction.oneTimeToken.create({
    data: {
      organizationId,
      userId,
      purpose,
      tokenHash: hashToken(rawToken),
      expiresAt
    }
  });
  return rawToken;
}

export async function registerClient(
  input: RegisterClientInput,
  options: { allowLocalActivationPreview?: boolean } = {}
): Promise<string | undefined> {
  const useLocalActivationPreview =
    options.allowLocalActivationPreview === true &&
    env.NODE_ENV === "development" &&
    !isEmailConfigured();
  if (!useLocalActivationPreview) ensureEmailConfigured();
  const organization = await resolveDefaultOrganization();
  const organizationId = organization.id;
  const passwordHash = await bcrypt.hash(createOpaqueToken(), BCRYPT_COST);
  const result = await withOrganizationTransaction(organizationId, async (transaction) => {
    const existing = await transaction.user.findUnique({
      where: {
        organizationId_email: {
          organizationId,
          email: input.email
        }
      },
      include: { role: { select: { code: true } } }
    });

    if (existing) {
      if (
        existing.status !== UserStatus.INVITED ||
        existing.deletedAt ||
        existing.role.code !== RoleCode.CLIENT
      ) return undefined;
      const activationToken = await issueOneTimeToken(
        transaction,
        organizationId,
        existing.id,
        OneTimeTokenPurpose.ACCOUNT_ACTIVATION,
        new Date(Date.now() + ACTIVATION_TOKEN_TTL_MS)
      );
      return { email: existing.email, slug: organization.slug, token: activationToken };
    }

    const clientRole = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: RoleCode.CLIENT } },
      select: { id: true }
    });
    const property = await transaction.property.findFirst({
      where: {
        organizationId,
        code: input.propertyCode,
        propertyType: input.propertyType,
        isActive: true,
        deletedAt: null
      },
      select: { id: true }
    });

    if (!clientRole) {
      throw new ApiError(500, "ROLE_CONFIGURATION_ERROR", "Client registration is not configured.");
    }
    if (!property) {
      throw new ApiError(400, "INVALID_PROPERTY", "The property code is invalid.");
    }

    const user = await transaction.user.create({
      data: {
        organizationId,
        roleId: clientRole.id,
        email: input.email,
        displayName: input.displayName,
        phone: input.phone,
        passwordHash,
        status: UserStatus.INVITED
      },
      select: { id: true, email: true }
    });
    const clientProfile = await transaction.clientProfile.create({
      data: {
        organizationId,
        userId: user.id,
        clientNumber: randomUUID()
      },
      select: { id: true }
    });
    await transaction.clientProperty.create({
      data: {
        organizationId,
        clientProfileId: clientProfile.id,
        propertyId: property.id,
        isPrimary: true
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: user.id,
        action: "CLIENT_REGISTERED",
        entityType: "USER",
        entityId: user.id
      }
    });
    const activationToken = await issueOneTimeToken(
      transaction,
      organizationId,
      user.id,
      OneTimeTokenPurpose.ACCOUNT_ACTIVATION,
      new Date(Date.now() + ACTIVATION_TOKEN_TTL_MS)
    );
    return { email: user.email, slug: organization.slug, token: activationToken };
  });

  if (result) {
    const activationLink = actionUrl("/activate", result.slug, result.token);
    if (useLocalActivationPreview) return activationLink;
    await sendActionEmail(
      result.email,
      "activate your account",
      activationLink
    );
  }
  return undefined;
}

export async function resendActivation(input: EmailActionInput): Promise<void> {
  ensureEmailConfigured();
  const organizationId = await resolveOrganizationId(input.organizationSlug);
  const result = await withOrganizationTransaction(organizationId, async (transaction) => {
    const organization = await transaction.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { slug: true, name: true }
    });
    const user = await transaction.user.findUnique({
      where: { organizationId_email: { organizationId, email: input.email } },
      select: {
        id: true,
        email: true,
        displayName: true,
        status: true,
        deletedAt: true,
        role: { select: { code: true } },
        employeeProfile: { select: { id: true } }
      }
    });
    if (!organization || !user || user.status !== UserStatus.INVITED || user.deletedAt) return undefined;
    const expiresAt = new Date(Date.now() + ACTIVATION_TOKEN_TTL_MS);
    const token = await issueOneTimeToken(
      transaction,
      organizationId,
      user.id,
      OneTimeTokenPurpose.ACCOUNT_ACTIVATION,
      expiresAt
    );
    return {
      email: user.email,
      slug: organization.slug,
      token,
      invitation: user.employeeProfile
        ? {
            employeeName: user.displayName,
            role: user.role.code.replaceAll("_", " ").toLowerCase()
              .replace(/\b\w/g, (letter) => letter.toUpperCase()),
            organizationName: organization.name,
            expiresAt
          }
        : undefined
    };
  });
  if (result) {
    await sendActionEmail(
      result.email,
      "activate your account",
      actionUrl("/activate", result.slug, result.token),
      result.invitation
    );
  }
}

export async function login(input: LoginInput): Promise<AuthSession> {
  const organizationId = await resolveOrganizationId(input.organizationSlug);
  const user = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.user.findFirst({
      where: {
        organizationId,
        OR: [
          { email: input.email },
          { username: input.email }
        ]
      },
      include: { role: { select: { code: true } } }
    })
  );
  const passwordHash = user?.passwordHash ?? await getDummyPasswordHash();
  const passwordMatches = await bcrypt.compare(input.password, passwordHash);
  if (!user || !passwordMatches || user.status !== UserStatus.ACTIVE || user.deletedAt) {
    throw invalidCredentials();
  }

  return withOrganizationTransaction(organizationId, async (transaction) => {
    const currentUser = await transaction.user.findFirst({
      where: {
        id: user.id,
        organizationId,
        status: UserStatus.ACTIVE,
        deletedAt: null
      },
      include: { role: { select: { code: true } } }
    });
    if (!currentUser || currentUser.passwordHash !== user.passwordHash) {
      throw invalidCredentials();
    }
    return createSession(transaction, currentUser);
  });
}

export async function updateCurrentProfile(
  organizationId: string,
  userId: string,
  input: UpdateCurrentProfileInput
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE
    `;
    const current = await transaction.user.findFirst({
      where: { id: userId, organizationId, status: UserStatus.ACTIVE, deletedAt: null },
      select: { displayName: true, username: true, phone: true }
    });
    if (!current) throw invalidCredentials();
    if (input.username) {
      const usernameOwner = await transaction.user.findFirst({
        where: { organizationId, id: { not: userId }, username: input.username },
        select: { id: true }
      });
      if (usernameOwner) {
        throw new ApiError(409, "USERNAME_ALREADY_IN_USE", "That username is already in use.");
      }
    }
    const updated = await transaction.user.update({
      where: { id: userId },
      data: {
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.username !== undefined ? { username: input.username } : {}),
        ...(input.phone !== undefined ? { phone: input.phone || null } : {})
      },
      select: {
        id: true,
        organizationId: true,
        email: true,
        username: true,
        displayName: true,
        phone: true,
        isOriginalSuperAdmin: true,
        role: { select: { code: true } }
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "ACCOUNT_PROFILE_UPDATED",
        entityType: "USER",
        entityId: userId,
        changes: {
          from: current,
          to: {
            ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
            ...(input.username !== undefined ? { username: input.username } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {})
          }
        }
      }
    });
    return { ...updated, role: updated.role.code };
  });
}

export async function changeCurrentPassword(
  organizationId: string,
  userId: string,
  input: ChangeCurrentPasswordInput
): Promise<void> {
  await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM users
      WHERE organization_id = ${organizationId}::uuid AND id = ${userId}::uuid
      FOR UPDATE
    `;
    const user = await transaction.user.findFirst({
      where: { id: userId, organizationId, status: UserStatus.ACTIVE, deletedAt: null },
      select: { passwordHash: true }
    });
    if (!user || !(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      throw new ApiError(403, "CURRENT_PASSWORD_INVALID", "The current password is incorrect.");
    }
    const now = new Date();
    await transaction.user.update({
      where: { id: userId },
      data: { passwordHash: await bcrypt.hash(input.newPassword, BCRYPT_COST), authVersion: { increment: 1 } }
    });
    await transaction.refreshToken.updateMany({
      where: { organizationId, userId, revokedAt: null },
      data: { revokedAt: now }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "ACCOUNT_PASSWORD_CHANGED",
        entityType: "USER",
        entityId: userId,
        changes: { passwordChanged: true }
      }
    });
  });
}

export async function requestCurrentEmailChange(
  organizationId: string,
  userId: string,
  input: RequestEmailChangeInput
): Promise<void> {
  ensureEmailConfigured();
  const result = await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM users
      WHERE organization_id = ${organizationId}::uuid AND id = ${userId}::uuid
      FOR UPDATE
    `;
    const [user, organization] = await Promise.all([
      transaction.user.findFirst({
        where: { id: userId, organizationId, status: UserStatus.ACTIVE, deletedAt: null },
        select: { email: true, passwordHash: true }
      }),
      transaction.organization.findFirst({
        where: { id: organizationId, deletedAt: null },
        select: { slug: true }
      })
    ]);
    if (!user || !organization) throw invalidCredentials();
    if (!(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      throw new ApiError(403, "CURRENT_PASSWORD_INVALID", "The current password is incorrect.");
    }
    if (input.email === user.email) {
      throw new ApiError(400, "EMAIL_UNCHANGED", "Enter a different email address.");
    }
    const emailOwner = await transaction.user.findFirst({
      where: {
        organizationId,
        id: { not: userId },
        OR: [{ email: input.email }, { pendingEmail: input.email }]
      },
      select: { id: true }
    });
    if (emailOwner) {
      throw new ApiError(409, "EMAIL_ALREADY_REGISTERED", "That email address is already in use.");
    }
    const token = await issueOneTimeToken(
      transaction,
      organizationId,
      userId,
      OneTimeTokenPurpose.EMAIL_CHANGE,
      new Date(Date.now() + ACTION_TOKEN_TTL_MS)
    );
    await transaction.user.update({
      where: { id: userId },
      data: { pendingEmail: input.email }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "ACCOUNT_EMAIL_CHANGE_REQUESTED",
        entityType: "USER",
        entityId: userId,
        changes: { from: user.email, to: input.email }
      }
    });
    return { email: input.email, slug: organization.slug, token };
  });
  await sendActionEmail(
    result.email,
    "verify your email address",
    emailChangeUrl(result.slug, result.token)
  );
}

export async function verifyCurrentEmailChange(input: VerifyEmailChangeInput): Promise<void> {
  const organizationId = await resolveOrganizationId(input.organizationSlug);
  await withOrganizationTransaction(organizationId, async (transaction) => {
    const tokenHash = hashToken(input.token);
    let token = await transaction.oneTimeToken.findUnique({ where: { tokenHash } });
    const now = new Date();
    if (
      !token ||
      token.organizationId !== organizationId ||
      token.purpose !== OneTimeTokenPurpose.EMAIL_CHANGE ||
      token.consumedAt ||
      token.expiresAt <= now
    ) {
      throw invalidActionToken();
    }
    await transaction.$queryRaw`
      SELECT id FROM users
      WHERE organization_id = ${organizationId}::uuid AND id = ${token.userId}::uuid
      FOR UPDATE
    `;
    token = await transaction.oneTimeToken.findUnique({ where: { tokenHash } });
    if (!token || token.consumedAt || token.expiresAt <= now) throw invalidActionToken();
    const user = await transaction.user.findFirst({
      where: { id: token.userId, organizationId, status: UserStatus.ACTIVE, deletedAt: null },
      select: { id: true, email: true, pendingEmail: true }
    });
    if (!user || !user.pendingEmail) throw invalidActionToken();
    const emailOwner = await transaction.user.findFirst({
      where: {
        organizationId,
        id: { not: user.id },
        deletedAt: null,
        email: user.pendingEmail
      },
      select: { id: true }
    });
    if (emailOwner) {
      throw new ApiError(409, "EMAIL_ALREADY_REGISTERED", "That email address is already in use.");
    }
    const consumed = await transaction.oneTimeToken.updateMany({
      where: {
        id: token.id,
        organizationId,
        purpose: OneTimeTokenPurpose.EMAIL_CHANGE,
        consumedAt: null,
        expiresAt: { gt: now }
      },
      data: { consumedAt: now }
    });
    if (consumed.count !== 1) throw invalidActionToken();
    await transaction.user.update({
      where: { id: user.id },
      data: {
        email: user.pendingEmail,
        pendingEmail: null,
        authVersion: { increment: 1 }
      }
    });
    await transaction.refreshToken.updateMany({
      where: { organizationId, userId: user.id, revokedAt: null },
      data: { revokedAt: now }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: user.id,
        action: "ACCOUNT_EMAIL_CHANGED",
        entityType: "USER",
        entityId: user.id,
        changes: { from: user.email, to: user.pendingEmail }
      }
    });
  });
}

export async function refreshSession(rawToken: string): Promise<AuthSession> {
  const claims = await verifyRefreshToken(rawToken);
  const now = new Date();
  const result = await withOrganizationTransaction(claims.organizationId, async (transaction) => {
    const stored = await transaction.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawToken) }
    });
    if (!stored || stored.organizationId !== claims.organizationId || stored.userId !== claims.userId) {
      return undefined;
    }
    if (stored.revokedAt || stored.tokenFamilyId !== claims.familyId || stored.expiresAt <= now) {
      if (stored.revokedAt || stored.tokenFamilyId === claims.familyId) {
        await transaction.refreshToken.updateMany({
          where: {
            organizationId: claims.organizationId,
            tokenFamilyId: stored.tokenFamilyId,
            revokedAt: null
          },
          data: { revokedAt: now }
        });
      }
      return undefined;
    }

    const user = await transaction.user.findFirst({
      where: {
        id: claims.userId,
        organizationId: claims.organizationId,
        status: UserStatus.ACTIVE,
        deletedAt: null
      },
      include: { role: { select: { code: true } } }
    });
    if (!user || user.authVersion !== claims.authVersion) {
      await transaction.refreshToken.updateMany({
        where: {
          organizationId: claims.organizationId,
          tokenFamilyId: stored.tokenFamilyId,
          revokedAt: null
        },
        data: { revokedAt: now }
      });
      return undefined;
    }

    const consumed = await transaction.refreshToken.updateMany({
      where: { id: stored.id, organizationId: claims.organizationId, revokedAt: null },
      data: { revokedAt: now }
    });
    if (consumed.count !== 1) {
      await transaction.refreshToken.updateMany({
        where: {
          organizationId: claims.organizationId,
          tokenFamilyId: stored.tokenFamilyId,
          revokedAt: null
        },
        data: { revokedAt: now }
      });
      return undefined;
    }

    const familyId = stored.tokenFamilyId;
    const permissions = await getEffectivePermissionsInTransaction(transaction, {
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role.code,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      phone: user.phone,
      isOriginalSuperAdmin: user.isOriginalSuperAdmin,
      status: user.status
    });
    const [accessToken, refresh] = await Promise.all([
      createAccessToken(user.id, user.organizationId, user.authVersion, familyId),
      createRefreshToken(user.id, user.organizationId, familyId, user.authVersion)
    ]);
    await transaction.refreshToken.create({
      data: {
        organizationId: user.organizationId,
        userId: user.id,
        tokenFamilyId: familyId,
        tokenHash: hashToken(refresh.token),
        expiresAt: refresh.expiresAt
      }
    });
    return {
      user: {
        id: user.id,
        organizationId: user.organizationId,
        email: user.email,
        username: user.username,
        displayName: user.displayName,
        phone: user.phone,
        isOriginalSuperAdmin: user.isOriginalSuperAdmin,
        role: user.role.code,
        status: user.status,
        permissions: [...permissions].sort()
      },
      accessToken,
      refreshToken: refresh.token
    };
  });
  if (!result) {
    throw new ApiError(401, "INVALID_REFRESH_TOKEN", "Authentication is required.");
  }
  return result;
}

export async function logout(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  let claims;
  try {
    claims = await verifyRefreshToken(rawToken);
  } catch {
    return;
  }
  const tokenHash = hashToken(rawToken);
  await withOrganizationTransaction(claims.organizationId, async (transaction) => {
    const stored = await transaction.refreshToken.findUnique({ where: { tokenHash } });
    if (!stored) return;
    const now = new Date();
    await transaction.refreshToken.updateMany({
      where: {
        organizationId: claims.organizationId,
        tokenFamilyId: stored.tokenFamilyId,
        revokedAt: null
      },
      data: { revokedAt: now }
    });
  });
}

export async function requestPasswordReset(input: EmailActionInput): Promise<void> {
  ensureEmailConfigured();
  const organizationId = await resolveOrganizationId(input.organizationSlug);
  const result = await withOrganizationTransaction(organizationId, async (transaction) => {
    const organization = await transaction.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { slug: true }
    });
    const user = await transaction.user.findUnique({
      where: { organizationId_email: { organizationId, email: input.email } },
      select: { id: true, email: true, status: true, deletedAt: true }
    });
    if (!organization || !user || user.status !== UserStatus.ACTIVE || user.deletedAt) return undefined;
    const token = await issueOneTimeToken(
      transaction,
      organizationId,
      user.id,
      OneTimeTokenPurpose.PASSWORD_RESET,
      new Date(Date.now() + ACTION_TOKEN_TTL_MS)
    );
    return { email: user.email, slug: organization.slug, token };
  });
  if (result) {
    await sendActionEmail(result.email, "reset your password", actionUrl("/reset-password", result.slug, result.token));
  }
}

export async function activateAccount(input: ActivateAccountInput): Promise<void> {
  const organizationId = await resolveOrganizationId(input.organizationSlug);
  const passwordHash = input.password
    ? await bcrypt.hash(input.password, BCRYPT_COST)
    : undefined;
  await withOrganizationTransaction(organizationId, async (transaction) => {
    const tokenHash = hashToken(input.token);
    const token = await transaction.oneTimeToken.findUnique({ where: { tokenHash } });
    const now = new Date();
    if (
      !token ||
      token.organizationId !== organizationId ||
      token.purpose !== OneTimeTokenPurpose.ACCOUNT_ACTIVATION ||
      token.consumedAt ||
      token.expiresAt <= now
    ) {
      throw invalidActionToken();
    }

    const user = await transaction.user.findFirst({
      where: { id: token.userId, organizationId, status: UserStatus.INVITED, deletedAt: null },
      select: { id: true }
    });
    if (!user) throw invalidActionToken();
    if (!passwordHash) {
      throw new ApiError(400, "ACTIVATION_PASSWORD_REQUIRED", "Set a password to activate your account.");
    }

    const consumed = await transaction.oneTimeToken.updateMany({
      where: {
        id: token.id,
        organizationId,
        consumedAt: null,
        expiresAt: { gt: now }
      },
      data: { consumedAt: now }
    });
    if (consumed.count !== 1) throw invalidActionToken();

    await transaction.user.update({
      where: { id: user.id },
      data: {
        status: UserStatus.ACTIVE,
        ...(passwordHash ? { passwordHash } : {})
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: user.id,
        action: "ACCOUNT_ACTIVATED",
        entityType: "USER",
        entityId: user.id
      }
    });
  });
}

export async function resetPassword(input: ResetPasswordInput): Promise<void> {
  const organizationId = await resolveOrganizationId(input.organizationSlug);
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  await withOrganizationTransaction(organizationId, async (transaction) => {
    const tokenHash = hashToken(input.token);
    let token = await transaction.oneTimeToken.findUnique({ where: { tokenHash } });
    const now = new Date();
    if (
      !token ||
      token.organizationId !== organizationId ||
      token.purpose !== OneTimeTokenPurpose.PASSWORD_RESET ||
      token.consumedAt ||
      token.expiresAt <= now
    ) {
      throw invalidActionToken();
    }

    await transaction.$queryRaw`
      SELECT id
      FROM users
      WHERE organization_id = ${organizationId}::uuid AND id = ${token.userId}::uuid
      FOR UPDATE
    `;
    token = await transaction.oneTimeToken.findUnique({ where: { tokenHash } });
    if (!token || token.consumedAt || token.expiresAt <= now) throw invalidActionToken();

    const user = await transaction.user.findFirst({
      where: { id: token.userId, organizationId, status: UserStatus.ACTIVE, deletedAt: null },
      select: { id: true }
    });
    if (!user) throw invalidActionToken();

    const consumed = await transaction.oneTimeToken.updateMany({
      where: {
        organizationId,
        userId: user.id,
        purpose: OneTimeTokenPurpose.PASSWORD_RESET,
        consumedAt: null,
      },
      data: { consumedAt: now }
    });
    if (consumed.count === 0) throw invalidActionToken();

    await transaction.user.update({
      where: { id: user.id },
      data: { passwordHash, authVersion: { increment: 1 } }
    });
    await transaction.refreshToken.updateMany({
      where: { organizationId, userId: user.id, revokedAt: null },
      data: { revokedAt: now }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: user.id,
        action: "PASSWORD_RESET",
        entityType: "USER",
        entityId: user.id
      }
    });
  });
}
