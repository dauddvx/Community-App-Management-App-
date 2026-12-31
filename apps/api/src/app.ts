import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { isTrustedAppOrigin } from "./config/origins.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { requestLoggerMiddleware } from "./middleware/request-logger.js";
import { authRouter } from "./routes/auth.routes.js";
import { adminRouter } from "./routes/admin.routes.js";
import { adminManagementRouter } from "./routes/admin-management.routes.js";
import { accessControlRouter } from "./routes/access-control.routes.js";
import { clientRouter } from "./routes/client.routes.js";
import { billingRouter } from "./routes/billing.routes.js";
import { billingWorkflowRouter } from "./routes/billing-workflow.routes.js";
import { clientBillingRouter } from "./routes/client-billing.routes.js";
import { complaintRouter } from "./routes/complaint.routes.js";
import { healthRouter } from "./routes/health.routes.js";
import { staffRouter } from "./routes/staff.routes.js";
import { violationEvidenceRouter } from "./routes/violation-evidence.routes.js";

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin: (origin, callback) => callback(null, isTrustedAppOrigin(origin) ? origin : false),
  credentials: true,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Accept", "Authorization", "Content-Type", "X-Request-Id"],
  optionsSuccessStatus: 204
}));
app.use(requestIdMiddleware);
app.use(requestLoggerMiddleware);
app.use(express.json({ limit: "1mb" }));
app.use("/api/auth", authRouter);
app.use("/api/admin/access-control", accessControlRouter);
app.use("/api/admin", adminRouter);
app.use("/api/admin", adminManagementRouter);
app.use("/api/client", clientRouter);
app.use("/api/admin/billing", billingRouter);
app.use("/api/billing", billingWorkflowRouter);
app.use("/api/client", clientBillingRouter);
app.use("/api/staff", staffRouter);
app.use("/api/complaints", complaintRouter);
app.use("/api/violations", violationEvidenceRouter);
app.use("/api", healthRouter);
app.use(notFoundHandler);
app.use(errorHandler);
