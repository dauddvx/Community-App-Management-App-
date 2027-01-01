import PDFDocument from "pdfkit";

export interface InvoicePdfDocument {
  organizationName: string;
  organizationAddress: string | null;
  organizationContactEmail: string | null;
  organizationContactPhone: string | null;
  invoiceNumber: string;
  complaintReference: string | null;
  currency: string;
  periodStart: Date;
  periodEnd: Date;
  generatedAt: Date;
  dueAt: Date;
  status: string;
  clientName: string;
  clientEmail: string;
  subtotal: string;
  taxPercent: string;
  taxAmount: string;
  additionalCharges: string;
  discount: string;
  total: string;
  items: Array<{
    descriptionSnapshot: string;
    serviceCategorySnapshot: string | null;
    chargeType: "SERVICE" | "LABOUR" | "MATERIAL" | "ADDITIONAL";
    propertySnapshot: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  adjustments: Array<{
    type: "CHARGE" | "CREDIT";
    amount: string;
    reason: string;
  }>;
}

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("en-PK", {
    dateStyle: "medium",
    timeZone: "Asia/Karachi"
  }).format(value);
}

export function renderInvoicePdf(invoice: InvoicePdfDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: "A4", margin: 48, bufferPages: true });
    const chunks: Buffer[] = [];
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    const money = (value: string) => {
      const amount = new Intl.NumberFormat("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(Number(value));
      return invoice.currency === "PKR" ? `Rs. ${amount}` : `${invoice.currency} ${amount}`;
    };
    const left = 48;
    const right = 547;
    const addRule = (y: number) => {
      document.moveTo(left, y).lineTo(right, y).strokeColor("#d8e0e8").stroke();
    };

    document.fillColor("#15324b").font("Helvetica-Bold").fontSize(20)
      .text("COMMUNITY MAINTENANCE PORTAL", left, 48, { width: 320 });
    document.fillColor("#587086").font("Helvetica").fontSize(9)
      .text(invoice.organizationName, left, 76, { width: 320 });
    const contactDetails = [
      invoice.organizationAddress,
      invoice.organizationContactEmail,
      invoice.organizationContactPhone
    ].filter(Boolean).join(" · ");
    document.fillColor("#587086").font("Helvetica").fontSize(7)
      .text(contactDetails || "Organization billing details", left, 90, { width: 320 });
    document.fillColor("#15324b").font("Helvetica-Bold").fontSize(23)
      .text("INVOICE", 390, 48, { width: 157, align: "right" });
    document.fillColor("#35495c").font("Helvetica").fontSize(9)
      .text(invoice.invoiceNumber, 390, 77, { width: 157, align: "right" });
    addRule(108);

    document.fillColor("#587086").font("Helvetica-Bold").fontSize(8)
      .text("BILL TO", left, 123)
      .text("BILLING PERIOD", 311, 123);
    document.fillColor("#15324b").font("Helvetica-Bold").fontSize(11)
      .text(invoice.clientName, left, 139, { width: 230 });
    document.fillColor("#35495c").font("Helvetica").fontSize(9)
      .text(invoice.clientEmail, left, 156, { width: 230 });
    document.fillColor("#15324b").font("Helvetica-Bold").fontSize(10)
      .text(`${formatDate(invoice.periodStart)} - ${formatDate(invoice.periodEnd)}`, 311, 139, { width: 236 });
    document.fillColor("#35495c").font("Helvetica").fontSize(9)
      .text(`Generated ${formatDate(invoice.generatedAt)}`, 311, 157)
      .text(`Due ${formatDate(invoice.dueAt)}`, 311, 171)
      .text(`Status: ${invoice.status.replaceAll("_", " ")}`, 311, 185);
    if (invoice.complaintReference) {
      document.fillColor("#35495c").font("Helvetica").fontSize(9)
        .text(`Complaint: ${invoice.complaintReference}`, left, 174, { width: 230 });
    }

    let y = 219;
    addRule(y);
    y += 12;
    document.fillColor("#587086").font("Helvetica-Bold").fontSize(8)
      .text("SERVICE", left, y, { width: 250 })
      .text("QTY", 338, y, { width: 35, align: "right" })
      .text("UNIT PRICE", 380, y, { width: 75, align: "right" })
      .text("AMOUNT", 460, y, { width: 87, align: "right" });
    y += 17;
    addRule(y);
    y += 10;

    for (const item of invoice.items) {
      const descriptionHeight = document.font("Helvetica-Bold").fontSize(9)
        .heightOfString(item.descriptionSnapshot, { width: 245 });
      const rowHeight = Math.max(34, descriptionHeight + 21);
      if (y + rowHeight > 720) {
        document.addPage();
        y = 55;
      }
      document.fillColor("#15324b").font("Helvetica-Bold").fontSize(9)
        .text(item.descriptionSnapshot, left, y, { width: 245 });
      document.fillColor("#587086").font("Helvetica").fontSize(8)
        .text(
          [item.serviceCategorySnapshot, item.propertySnapshot].filter(Boolean).join(" · "),
          left,
          y + descriptionHeight + 3,
          { width: 245 }
        );
      document.fillColor("#35495c").font("Helvetica").fontSize(9)
        .text(String(item.quantity), 338, y, { width: 35, align: "right" })
        .text(money(item.unitPrice), 380, y, { width: 75, align: "right" })
        .text(money(item.lineTotal), 460, y, { width: 87, align: "right" });
      y += rowHeight;
      addRule(y);
      y += 10;
    }

    if (invoice.adjustments.length > 0) {
      y += 6;
      document.fillColor("#15324b").font("Helvetica-Bold").fontSize(9).text("Authorized adjustments", left, y);
      y += 15;
      for (const adjustment of invoice.adjustments) {
        const signedAmount = adjustment.type === "CREDIT" ? `-${money(adjustment.amount)}` : money(adjustment.amount);
        document.fillColor("#35495c").font("Helvetica").fontSize(8)
          .text(adjustment.reason, left, y, { width: 365 })
          .text(signedAmount, 460, y, { width: 87, align: "right" });
        y += 15;
      }
    }

    const summaryStart = Math.max(y + 18, 560);
    if (summaryStart + 105 > 730) {
      document.addPage();
      y = 56;
    } else {
      y = summaryStart;
    }
    const summary: Array<[string, string]> = [
      ["Subtotal", money(invoice.subtotal)],
      [`Tax (${invoice.taxPercent}%)`, money(invoice.taxAmount)],
      ["Additional charges", money(invoice.additionalCharges)],
      ["Discount", `-${money(invoice.discount)}`]
    ];
    for (const [label, value] of summary) {
      document.fillColor("#35495c").font("Helvetica").fontSize(9)
        .text(label, 342, y, { width: 105 })
        .text(value, 450, y, { width: 97, align: "right" });
      y += 17;
    }
    addRule(y + 1);
    y += 11;
    document.fillColor("#15324b").font("Helvetica-Bold").fontSize(13)
      .text("TOTAL PAYABLE", 342, y, { width: 130 })
      .text(money(invoice.total), 450, y, { width: 97, align: "right" });

    const billingContact = [
      invoice.organizationContactEmail,
      invoice.organizationContactPhone
    ].filter(Boolean).join(" · ");
    document.fillColor("#587086").font("Helvetica").fontSize(8)
      .text(
        billingContact
          ? `Billing assistance: ${billingContact}`
          : "For billing assistance, contact your organization administrator through the Community Maintenance Portal.",
        left,
        770,
        {
        width: right - left,
        align: "center"
        }
      );
    document.end();
  });
}
