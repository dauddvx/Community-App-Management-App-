import type { ReactNode } from "react";
import { ApiRequestError } from "../services/cmp-api.js";

export function dateTime(value: string): string {
  const formatted = new Intl.DateTimeFormat("en-PK", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Karachi"
  }).format(new Date(value));
  return `${formatted} PKT`;
}

export function formatMoney(value: string | number, currency = "PKR"): string {
  const amount = new Intl.NumberFormat("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number(value));
  return currency === "PKR" ? `Rs. ${amount}` : `${currency} ${amount}`;
}

export function currentBillingMonth(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit"
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  if (!year || !month) throw new Error("Unable to determine the current billing month.");
  return `${year}-${month}`;
}

export function dateTimeLocalInput(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  const hour = part("hour");
  const minute = part("minute");
  if (!year || !month || !day || !hour || !minute) {
    throw new Error("Unable to format the date and time in Pakistan Standard Time.");
  }
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

export function dateTimeLocalToIso(value: string): string {
  const date = new Date(`${value}+05:00`);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Please enter a valid date and time in Pakistan Standard Time.");
  }
  return date.toISOString();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function ErrorNotice({ error, showDetails = false }: { error: unknown; showDetails?: boolean }) {
  if (!error) return null;
  const details = showDetails && error instanceof ApiRequestError ? error.details : undefined;
  const requestId = error instanceof ApiRequestError ? error.requestId : undefined;
  return (
    <div className="cmp-feature-error" role="alert">
      <div>{errorMessage(error)}</div>
      {requestId ? <small className="cmp-feature-error-reference">Reference: {requestId}</small> : null}
      {details?.length
        ? <ul>{details.map((detail, index) => (
            <li key={`${detail.path}-${index}`}>
              {detail.path ? <><strong>{detail.path.replace(/^body\./, "")}</strong>: </> : null}
              {detail.message}
            </li>
          ))}</ul>
        : null}
    </div>
  );
}

export function PageHeading({
  eyebrow,
  title,
  description,
  action
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="cmp-page-heading cmp-feature-heading">
      <div>
        <p className="cmp-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action ? <div className="cmp-heading-actions">{action}</div> : null}
    </div>
  );
}
