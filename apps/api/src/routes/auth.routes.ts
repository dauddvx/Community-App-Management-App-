import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { RequestHandler, Response } from "express";
import { DEFAULT_ORGANIZATION } from "@cmp/contracts";
import { env } from "../config/env.js";
import { authenticate, getAuthContext, requireSameOrigin } from "../middleware/auth.middleware.js";
import { getEffectivePermissions } from "../services/permission.service.js";
import { validateRequest } from "../validators/request.validator.js";
import {
  activateAccountSchema,
  emailActionSchema,
  loginSchema,
  registerClientSchema,
  resetPasswordSchema,
  updateCurrentProfileSchema,
  changeCurrentPasswordSchema,
  requestEmailChangeSchema,
  verifyEmailChangeSchema
} from "../validators/auth.validator.js";
import type {
  ActivateAccountInput,
  ChangeCurrentPasswordInput,
  EmailActionInput,
  LoginInput,
  RegisterClientInput,
  ResetPasswordInput,
  RequestEmailChangeInput,
  UpdateCurrentProfileInput,
  VerifyEmailChangeInput
} from "../validators/auth.validator.js";
import {
  activateAccount,
  changeCurrentPassword,
  login,
  logout,
  refreshSession,
  registerClient,
  requestCurrentEmailChange,
  requestPasswordReset,
  resendActivation,
  resetPassword,
  updateCurrentProfile,
  verifyCurrentEmailChange
} from "../services/auth.service.js";
import { clearAuthCookies, readAuthCookies, setAuthCookies } from "../utils/auth-cookies.js";
import { ApiError } from "../utils/api-error.js";

const router = Router();

function createAuthLimiter(limit: number, windowMs: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many authentication attempts. Try again later.",
          requestId: response.getHeader("X-Request-Id")
        }
      });
    }
  });
}

const loginLimiter = createAuthLimiter(20, 15 * 60 * 1000);
const registrationLimiter = createAuthLimiter(env.NODE_ENV === "development" ? 100 : 5, 60 * 60 * 1000);
const recoveryLimiter = createAuthLimiter(5, 15 * 60 * 1000);
const refreshLimiter = createAuthLimiter(10, 15 * 60 * 1000);
const activationLimiter = createAuthLimiter(10, 15 * 60 * 1000);
const passwordResetLimiter = createAuthLimiter(10, 15 * 60 * 1000);
const emailVerificationLimiter = createAuthLimiter(10, 15 * 60 * 1000);

function validatedBody<T>(response: Response): T {
  const validatedRequest = response.locals.validatedRequest as { body: T } | undefined;
  if (!validatedRequest) {
    throw new ApiError(500, "REQUEST_VALIDATION_MISSING", "Request validation did not complete.");
  }
  return validatedRequest.body;
}

function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

router.get("/config", (_request, response) => {
  response.json({ data: DEFAULT_ORGANIZATION });
});

router.post(
  "/register",
  requireSameOrigin,
  registrationLimiter,
  validateRequest(registerClientSchema),
  async (request, response) => {
    const developmentActivationUrl = await registerClient(
      validatedBody<RegisterClientInput>(response),
      {
        allowLocalActivationPreview:
          env.NODE_ENV === "development" && isLoopbackAddress(request.socket.remoteAddress)
      }
    );
    response.status(202).json({
      message: developmentActivationUrl
        ? "Local development activation link created. No email was sent."
        : "If eligible, an account activation email will be sent.",
      ...(developmentActivationUrl ? { developmentActivationUrl } : {})
    });
  }
);

router.patch(
  "/me/profile",
  authenticate,
  requireSameOrigin,
  validateRequest(updateCurrentProfileSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { body: UpdateCurrentProfileInput };
    response.json({ user: await updateCurrentProfile(organizationId, userId, validated.body) });
  }
);

router.post(
  "/me/password",
  authenticate,
  requireSameOrigin,
  validateRequest(changeCurrentPasswordSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { body: ChangeCurrentPasswordInput };
    await changeCurrentPassword(organizationId, userId, validated.body);
    response.status(204).end();
  }
);

router.post(
  "/me/email",
  authenticate,
  requireSameOrigin,
  validateRequest(requestEmailChangeSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { body: RequestEmailChangeInput };
    await requestCurrentEmailChange(organizationId, userId, validated.body);
    response.status(202).json({ message: "A verification link will be sent to the new email address." });
  }
);

router.post(
  "/email/verify",
  requireSameOrigin,
  emailVerificationLimiter,
  validateRequest(verifyEmailChangeSchema),
  async (_request, response) => {
    const validated = response.locals.validatedRequest as { body: VerifyEmailChangeInput };
    await verifyCurrentEmailChange(validated.body);
    response.json({ message: "Email address verified. Sign in with the new address." });
  }
);

router.post(
  "/login",
  requireSameOrigin,
  loginLimiter,
  validateRequest(loginSchema),
  async (request, response) => {
    const session = await login(validatedBody<LoginInput>(response));
    setAuthCookies(response, session.accessToken, session.refreshToken, request.get("origin"));
    response.json({ user: session.user });
  }
);

router.post(
  "/refresh",
  requireSameOrigin,
  refreshLimiter,
  async (request, response, next) => {
    try {
      const { refreshToken } = readAuthCookies(request.headers.cookie);
      if (!refreshToken) {
        throw new ApiError(401, "INVALID_REFRESH_TOKEN", "Authentication is required.");
      }
      const session = await refreshSession(refreshToken);
      setAuthCookies(response, session.accessToken, session.refreshToken, request.get("origin"));
      response.status(204).end();
    } catch (error) {
      clearAuthCookies(response, request.get("origin"));
      next(error);
    }
  }
);

router.post("/logout", requireSameOrigin, async (request, response, next) => {
  try {
    const { refreshToken } = readAuthCookies(request.headers.cookie);
    await logout(refreshToken);
    clearAuthCookies(response, request.get("origin"));
    response.status(204).end();
  } catch (error) {
    clearAuthCookies(response, request.get("origin"));
    next(error);
  }
});

router.post(
  "/activation/resend",
  requireSameOrigin,
  recoveryLimiter,
  validateRequest(emailActionSchema),
  async (_request, response) => {
    await resendActivation(validatedBody<EmailActionInput>(response));
    response.status(202).json({ message: "If eligible, an account activation email will be sent." });
  }
);

router.post(
  "/activate",
  requireSameOrigin,
  activationLimiter,
  validateRequest(activateAccountSchema),
  async (_request, response) => {
    await activateAccount(validatedBody<ActivateAccountInput>(response));
    response.json({ message: "Account activated. You can now sign in." });
  }
);

router.post(
  "/password/forgot",
  requireSameOrigin,
  recoveryLimiter,
  validateRequest(emailActionSchema),
  async (_request, response) => {
    await requestPasswordReset(validatedBody<EmailActionInput>(response));
    response.status(202).json({ message: "If the account is eligible, password reset instructions will be sent." });
  }
);

router.post(
  "/password/reset",
  requireSameOrigin,
  passwordResetLimiter,
  validateRequest(resetPasswordSchema),
  async (_request, response) => {
    await resetPassword(validatedBody<ResetPasswordInput>(response));
    response.json({ message: "Password reset successfully. Please sign in again." });
  }
);

router.get("/me", authenticate, async (request, response) => {
  const { userId, organizationId, email, username, displayName, phone, isOriginalSuperAdmin, status, role } =
    getAuthContext(request);
  const permissions = await getEffectivePermissions(getAuthContext(request));
  response.json({
    user: {
      id: userId,
      organizationId,
      email,
      username,
      displayName,
      phone,
      isOriginalSuperAdmin,
      status,
      role,
      permissions: [...permissions].sort()
    }
  });
});

export { router as authRouter };
