import { Capacitor } from "@capacitor/core";

export type CmpRole = "ADMIN" | "CLIENT" | "MANAGER" | "WORKER" | "FIELD_WORKER";

export function canManageOrganization(role: CmpRole): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function isTaskWorker(role: CmpRole): boolean {
  return role === "WORKER" || role === "FIELD_WORKER";
}

export interface CmpUser {
  id: string;
  organizationId: string;
  email: string;
  username: string | null;
  displayName: string;
  phone: string | null;
  isOriginalSuperAdmin: boolean;
  status: "ACTIVE" | "INVITED" | "INVITATION_REVOKED" | "SUSPENDED";
  role: CmpRole;
  permissions?: string[];
}

export interface ApiErrorDetail {
  path: string;
  message: string;
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly details?: ApiErrorDetail[],
    readonly requestId?: string
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const emulatorApiBaseUrl = import.meta.env.DEV ? "http://10.0.2.2:5000/api" : undefined;
const nativeApiBaseUrl = configuredApiBaseUrl || emulatorApiBaseUrl;
const resolvedApiBaseUrl = Capacitor.isNativePlatform()
  ? nativeApiBaseUrl
  : configuredApiBaseUrl || "/api";
if (!resolvedApiBaseUrl) {
  throw new Error("VITE_API_BASE_URL is required for native production builds.");
}
export const apiBaseUrl = resolvedApiBaseUrl.replace(/\/+$/, "");

let refreshRequest: Promise<boolean> | undefined;

const responseTimeouts = new WeakMap<Response, {
  cleanup: () => void;
  didTimeout: () => boolean;
}>();

function releaseResponseTimeout(response: Response): void {
  const timeout = responseTimeouts.get(response);
  timeout?.cleanup();
  responseTimeouts.delete(response);
}

async function readResponseJson<T>(response: Response): Promise<T> {
  const timeout = responseTimeouts.get(response);
  try {
    return await response.json() as T;
  } catch (error) {
    if (timeout?.didTimeout()) {
      throw new ApiRequestError("The request timed out. Please try again.", 0, "REQUEST_TIMEOUT");
    }
    throw error;
  } finally {
    releaseResponseTimeout(response);
  }
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 30_000);
  const callerSignal = init.signal;
  const abortFromCaller = () => controller.abort(callerSignal?.reason);
  let responseReturned = false;
  const cleanup = () => {
    window.clearTimeout(timeoutId);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  };
  if (callerSignal?.aborted) {
    abortFromCaller();
  } else {
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
  }

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    responseTimeouts.set(response, {
      cleanup,
      didTimeout: () => timedOut
    });
    responseReturned = true;
    return response;
  } catch (error) {
    if (timedOut) {
      throw new ApiRequestError("The request timed out. Please try again.", 0, "REQUEST_TIMEOUT");
    }
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiRequestError("The service could not be reached. Check your connection and try again.", 0);
  } finally {
    if (!responseReturned) cleanup();
  }
}

async function refreshSession(): Promise<boolean> {
  refreshRequest ??= fetchWithTimeout(`${apiBaseUrl}/auth/refresh`, {
    method: "POST",
    credentials: "include"
  })
    .then((response) => {
      try {
        return response.ok;
      } finally {
        releaseResponseTimeout(response);
      }
    })
    .finally(() => {
      refreshRequest = undefined;
    });
  return refreshRequest;
}

async function send<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const requestInit: RequestInit = {
    ...init,
    headers,
    credentials: "include"
  };
  let response = await fetchWithTimeout(`${apiBaseUrl}${path}`, requestInit);

  if (
    response.status === 401 &&
    path !== "/auth/login" &&
    path !== "/auth/refresh" &&
    path !== "/auth/logout"
  ) {
    releaseResponseTimeout(response);
    if (await refreshSession()) {
      response = await fetchWithTimeout(`${apiBaseUrl}${path}`, requestInit);
    }
    if (response.status === 401) {
      window.dispatchEvent(new Event("cmp:session-expired"));
    }
  }

  if (!response.ok) {
    let payload: { error?: { code?: string; message?: string; details?: ApiErrorDetail[]; requestId?: string } } = {};
    try {
      payload = await readResponseJson<{
        error?: { code?: string; message?: string; details?: ApiErrorDetail[]; requestId?: string };
      }>(response);
    } catch (error) {
      if (error instanceof ApiRequestError) throw error;
      payload = {};
    }
    throw new ApiRequestError(
      payload.error?.message ?? `Request failed with status ${response.status}.`,
      response.status,
      payload.error?.code,
      payload.error?.details,
      typeof payload.error?.requestId === "string" ? payload.error.requestId : undefined
    );
  }
  if (response.status === 204) {
    releaseResponseTimeout(response);
    return undefined as T;
  }
  return await readResponseJson<T>(response);
}

export function getCurrentUser(): Promise<CmpUser> {
  return send<{ user: CmpUser }>("/auth/me").then((result) => result.user);
}

export function signIn(input: {
  organizationSlug: string;
  email: string;
  password: string;
}): Promise<CmpUser> {
  return send<{ user: CmpUser }>("/auth/login", {
    method: "POST",
    body: JSON.stringify(input)
  }).then((result) => result.user);
}

export function signOut(): Promise<void> {
  return send<void>("/auth/logout", { method: "POST" });
}

export function apiGet<T>(path: string): Promise<T> {
  return send<T>(path);
}

export function apiPost<T>(path: string, body: unknown): Promise<T> {
  return send<T>(path, { method: "POST", body: JSON.stringify(body) });
}

export function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return send<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

export function apiPut<T>(path: string, body: unknown): Promise<T> {
  return send<T>(path, { method: "PUT", body: JSON.stringify(body) });
}

export function apiDelete<T>(path: string): Promise<T> {
  return send<T>(path, { method: "DELETE" });
}

export function apiUpload<T>(path: string, body: FormData): Promise<T> {
  return send<T>(path, { method: "POST", body });
}

export async function apiDownload(path: string): Promise<Blob> {
  const requestInit: RequestInit = { credentials: "include" };
  let response = await fetchWithTimeout(`${apiBaseUrl}${path}`, requestInit);
  if (response.status === 401) {
    releaseResponseTimeout(response);
    if (await refreshSession()) {
      response = await fetchWithTimeout(`${apiBaseUrl}${path}`, requestInit);
    }
    if (response.status === 401) {
      window.dispatchEvent(new Event("cmp:session-expired"));
    }
  }
  if (!response.ok) {
    let payload: { error?: { code?: string; message?: string; details?: ApiErrorDetail[]; requestId?: string } } = {};
    try {
      payload = await readResponseJson<{
        error?: { code?: string; message?: string; details?: ApiErrorDetail[]; requestId?: string };
      }>(response);
    } catch (error) {
      if (error instanceof ApiRequestError) throw error;
    }
    throw new ApiRequestError(
      payload.error?.message ?? `Request failed with status ${response.status}.`,
      response.status,
      payload.error?.code,
      payload.error?.details,
      typeof payload.error?.requestId === "string" ? payload.error.requestId : undefined
    );
  }
  try {
    return await response.blob();
  } finally {
    releaseResponseTimeout(response);
  }
}
