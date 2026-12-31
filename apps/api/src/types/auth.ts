import type { RoleCode } from "../generated/prisma/client.js";
import type { UserStatus } from "../generated/prisma/client.js";

export interface AuthContext {
  userId: string;
  organizationId: string;
  role: RoleCode;
  email: string;
  username: string | null;
  displayName: string;
  phone: string | null;
  isOriginalSuperAdmin: boolean;
  status: UserStatus;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}
