import type { RequestHandler } from "express";
import { RoleCode } from "../generated/prisma/client.js";
import { isTrustedAppOrigin } from "../config/origins.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import { hasPermission, type PermissionAction, type PermissionModule } from "../services/permission.service.js";
import type { AuthContext } from "../types/auth.js";
import { ApiError } from "../utils/api-error.js";
import { readAuthCookies } from "../utils/auth-cookies.js";
import { verifyAccessToken } from "../utils/auth-token.js";

export const authenticate: RequestHandler = async (request, _response, next) => {
  try {
    const { accessToken } = readAuthCookies(request.headers.cookie);
    if (!accessToken) {
      throw new ApiError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }

    const claims = await verifyAccessToken(accessToken);
    const { user, activeSession } = await withOrganizationTransaction(
      claims.organizationId,
      async (transaction) => {
        const user = await transaction.user.findFirst({
          where: {
            id: claims.userId,
            organizationId: claims.organizationId,
            status: "ACTIVE",
            deletedAt: null
          },
          select: {
            id: true,
            organizationId: true,
            email: true,
            username: true,
            displayName: true,
            phone: true,
            isOriginalSuperAdmin: true,
            status: true,
            authVersion: true,
            role: { select: { code: true } }
          }
        });
        const activeSession = await transaction.refreshToken.findFirst({
          where: {
            organizationId: claims.organizationId,
            userId: claims.userId,
            tokenFamilyId: claims.familyId,
            revokedAt: null,
            expiresAt: { gt: new Date() }
          },
          select: { id: true }
        });
        return { user, activeSession };
      }
    );

    if (!user || user.authVersion !== claims.authVersion || !activeSession) {
      throw new ApiError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }

    request.auth = {
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role.code,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      phone: user.phone,
      isOriginalSuperAdmin: user.isOriginalSuperAdmin,
      status: user.status
    };
    next();
  } catch (error) {
    next(error);
  }
};

export function requireRole(...roles: RoleCode[]): RequestHandler {
  return (request, _response, next) => {
    if (!request.auth) {
      next(new ApiError(401, "AUTHENTICATION_REQUIRED", "Authentication is required."));
      return;
    }
    if (!roles.includes(request.auth.role)) {
      next(new ApiError(403, "FORBIDDEN", "You do not have permission to access this resource."));
      return;
    }
    next();
  };
}

export const authenticateUser = authenticate;

export function authorizeRole(...roles: RoleCode[]): RequestHandler {
  return requireRole(...roles);
}

function requestPermission(method: string, pathname: string): {
  module: PermissionModule;
  action: PermissionAction;
} | undefined {
  const path = pathname.split("?", 1)[0] ?? "";
  const methodAction: PermissionAction = method === "GET" || method === "HEAD"
    ? "VIEW"
    : method === "POST"
      ? "CREATE"
      : method === "DELETE"
        ? "DELETE"
        : "EDIT";
  const permission = (module: PermissionModule, action: PermissionAction = methodAction) => ({ module, action });

  if (/^\/api\/admin\/access-control(?:\/|$)/.test(path)) return permission("ACCESS_CONTROL", "MANAGE");
  if (/^\/api\/admin\/dashboard$/.test(path)) return permission("DASHBOARD");
  if (/^\/api\/admin\/(?:clients|maintenance-staff)(?:\/|$)/.test(path)) return permission("CLIENTS");
  if (/^\/api\/admin\/employees(?:\/|$)/.test(path)) {
    if (/\/role$/.test(path)) return permission("EMPLOYEES", "MANAGE");
    if (/\/sessions$/.test(path)) return permission("EMPLOYEES", "MANAGE");
    return permission("EMPLOYEES", methodAction);
  }
  if (/^\/api\/admin\/users\/[^/]+\/status$/.test(path)) return permission("EMPLOYEES", "EDIT");
  if (/^\/api\/admin\/reports(?:\/|$)/.test(path) || /^\/api\/admin\/violation-reports$/.test(path)) {
    return permission("REPORTS");
  }
  if (/^\/api\/admin\/maintenance-evidence-policy$/.test(path)) {
    return permission("ORGANIZATION_SETTINGS", "MANAGE");
  }
  if (/^\/api\/admin\/complaint-categories(?:\/|$)/.test(path)) return permission("COMPLAINTS");
  if (/^\/api\/admin\/complaints(?:\/|$)/.test(path)) {
    if (/\/assign$/.test(path)) return permission("ASSIGNMENTS", "ASSIGN");
    if (/\/verify$/.test(path)) return permission("COMPLAINTS", "APPROVE");
    return permission("COMPLAINTS");
  }
  if (/^\/api\/admin\/violations(?:\/|$)/.test(path) || /^\/api\/admin\/violation-categories(?:\/|$)/.test(path)) {
    if (/\/fines\/[^/]+\/invoice$/.test(path)) return permission("BILLING", "CREATE");
    if (/\/fines\/[^/]+$/.test(path)) return permission("FINE_APPROVAL", "APPROVE");
    if (/\/appeals\/[^/]+$/.test(path)) return permission("VIOLATIONS", "APPROVE");
    return permission("VIOLATIONS");
  }
  if (/^\/api\/admin\/billing(?:\/|$)/.test(path)) {
    if (/\/settings$/.test(path)) return permission("ORGANIZATION_SETTINGS");
    if (/\/invoices\/[^/]+\/(?:issue|email\/resend)$/.test(path)) return permission("INVOICE_DELIVERY", "MANAGE");
    if (/\/invoices\/[^/]+\/adjustments$/.test(path)) return permission("BILLING", "EDIT");
    if (/\/invoices\/[^/]+\/payments$/.test(path)) return permission("BILLING", "CREATE");
    return permission("BILLING");
  }
  if (/^\/api\/billing(?:\/|$)/.test(path)) {
    if (/\/review$/.test(path)) return permission("INVOICE_VERIFICATION", "APPROVE");
    if (/\/(?:send|email\/resend)$/.test(path)) return permission("INVOICE_DELIVERY", "MANAGE");
    if (/\/bills\/[^/]+\/attachments$/.test(path)) return permission("BILLING", "CREATE");
    if (/\/bills\/[^/]+$/.test(path) && method === "PATCH") return permission("BILLING", "EDIT");
    return permission("BILLING");
  }
  if (/^\/api\/staff\/notifications$/.test(path)) return permission("NOTIFICATIONS");
  if (/^\/api\/staff\/tasks(?:\/|$)/.test(path)) {
    if (/\/remarks$/.test(path) || /\/attachments$/.test(path)) return permission("MAINTENANCE_TASKS", "CREATE");
    return permission("MAINTENANCE_TASKS");
  }
  if (/^\/api\/staff\/violations(?:\/|$)/.test(path)) return permission("VIOLATIONS");
  if (/^\/api\/client\/notifications$/.test(path)) return permission("NOTIFICATIONS");
  if (/^\/api\/client\/properties$/.test(path)) return permission("CLIENTS");
  if (/^\/api\/client\/complaint-categories$/.test(path) || /^\/api\/client\/complaints(?:\/|$)/.test(path)) {
    return permission("COMPLAINTS");
  }
  if (/^\/api\/client\/violations(?:\/|$)/.test(path)) return permission("VIOLATIONS");
  if (/^\/api\/client\/(?:invoices|billing-summary)(?:\/|$)/.test(path)) return permission("BILLING");
  if (/^\/api\/complaints\/[^/]+\/attachments\/[^/]+$/.test(path)) return permission("COMPLAINTS");
  if (/^\/api\/violations\/[^/]+\/attachments\/[^/]+$/.test(path)) return permission("VIOLATIONS");
  return undefined;
}

export const authorizePermission: RequestHandler = async (request, response, next) => {
  try {
    const auth = getAuthContext(request);
    const permission = requestPermission(request.method, request.originalUrl);
    const allowed = permission ? await hasPermission(auth, permission) : false;
    if (!allowed) {
      await withOrganizationTransaction(auth.organizationId, (transaction) =>
        transaction.auditLog.create({
          data: {
            organizationId: auth.organizationId,
            actorUserId: auth.userId,
            action: "ACCESS_DENIED",
            entityType: "API_REQUEST",
            entityId: auth.userId,
            requestId: String(response.getHeader("X-Request-Id") ?? "") || undefined,
            changes: {
              method: request.method,
              path: request.path,
              module: permission?.module ?? null,
              permissionAction: permission?.action ?? null
            }
          }
        })
      );
      next(new ApiError(403, "PERMISSION_DENIED", "You do not have permission to access this resource."));
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
};

export const authorizeOrganization: RequestHandler = (request, _response, next) => {
  const auth = request.auth;
  const requestedOrganizationId = request.params.organizationId;
  if (!auth || (requestedOrganizationId && requestedOrganizationId !== auth.organizationId)) {
    next(new ApiError(auth ? 403 : 401, auth ? "ORGANIZATION_ACCESS_DENIED" : "AUTHENTICATION_REQUIRED",
      auth ? "You cannot access another organization." : "Authentication is required."));
    return;
  }
  next();
};

export function authorizeResourceOwnership(
  resolveOwner: (request: Express.Request) => Promise<string | null>
): RequestHandler {
  return async (request, _response, next) => {
    try {
      const auth = getAuthContext(request);
      const ownerUserId = await resolveOwner(request);
      if (ownerUserId !== auth.userId) {
        throw new ApiError(404, "RESOURCE_NOT_FOUND", "The requested resource was not found.");
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const requireSameOrigin: RequestHandler = (request, _response, next) => {
  if (!isTrustedAppOrigin(request.get("origin"))) {
    next(new ApiError(403, "INVALID_ORIGIN", "This request origin is not allowed."));
    return;
  }
  next();
};

export function getAuthContext(request: Express.Request): AuthContext {
  if (!request.auth) {
    throw new ApiError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  return request.auth;
}
