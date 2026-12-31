import { describe, expect, it } from "vitest";
import { renderInvoicePdf } from "./invoice-pdf.service.js";

describe("invoice PDF rendering", () => {
  it("produces a printable PDF document containing service lines", async () => {
    const pdf = await renderInvoicePdf({
      organizationName: "Test Community",
      organizationAddress: "123 Community Road",
      organizationContactEmail: "billing@example.test",
      organizationContactPhone: "+92 300 1234567",
      invoiceNumber: "CMP-202612-TEST1234",
      currency: "PKR",
      periodStart: new Date("2026-12-01T00:00:00.000Z"),
      periodEnd: new Date("2026-12-31T00:00:00.000Z"),
      generatedAt: new Date("2027-01-01T00:00:00.000Z"),
      dueAt: new Date("2027-01-15T00:00:00.000Z"),
      status: "ISSUED",
      clientName: "Invoice Recipient",
      clientEmail: "client@example.test",
      subtotal: "2000.00",
      taxPercent: "0.00",
      taxAmount: "0.00",
      additionalCharges: "0.00",
      discount: "0.00",
      total: "2000.00",
      items: [{
        descriptionSnapshot: "Maintenance service",
        propertySnapshot: "Apartment A-302",
        quantity: 1,
        unitPrice: "2000.00",
        lineTotal: "2000.00"
      }],
      adjustments: []
    });

    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.byteLength).toBeGreaterThan(1000);
  });
});
