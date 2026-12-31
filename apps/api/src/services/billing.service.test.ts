import { describe, expect, it } from "vitest";
import { calculateInvoiceAmounts } from "./billing.service.js";

describe("monthly invoice calculations", () => {
  it("calculates subtotal, percentage discount, tax, charges, and credits to cents", () => {
    expect(calculateInvoiceAmounts(7500, 5, 10, 100, 25)).toEqual({
      subtotal: "7500.00",
      taxAmount: "341.25",
      additionalCharges: "100.00",
      discount: "775.00",
      manualDiscount: "25.00",
      total: "7166.25"
    });
  });

  it("handles clients without billable work and rounds half-cent tax upward", () => {
    expect(calculateInvoiceAmounts(0, 5, 0)).toMatchObject({
      subtotal: "0.00",
      taxAmount: "0.00",
      total: "0.00"
    });
    expect(calculateInvoiceAmounts(0.1, 5, 0).taxAmount).toBe("0.01");
  });

  it("rejects credits that reduce the taxable amount below zero", () => {
    expect(() => calculateInvoiceAmounts(100, 0, 0, 0, 100.01)).toThrowError(
      expect.objectContaining({ code: "BILLING_ADJUSTMENT_EXCEEDS_TOTAL" })
    );
  });
});
