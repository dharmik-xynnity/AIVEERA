import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseUpload } from "@/lib/services/bulk";

// exceljs runs with an overridden unzipper (package.json "overrides"), so check that its .xlsx files still read and write.
describe("bulk upload files", () => {
  it("reads an .xlsx sheet: headers from row 1, dates as YYYY-MM-DD, empty rows skipped", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Recipients");
    ws.addRow([" Name ", "Email", "Issued"]);
    ws.addRow(["Asha Patel", "asha@example.com", new Date(Date.UTC(2026, 11, 1))]);
    ws.addRow([]);
    ws.addRow(["Ravi Shah", "ravi@example.com", new Date(Date.UTC(2026, 11, 2))]);
    const buffer = await wb.xlsx.writeBuffer();
    const file = new File([buffer], "recipients.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

    const { headers, rows } = await parseUpload(file);
    expect(headers).toEqual(["Name", "Email", "Issued"]);
    expect(rows).toEqual([
      { Name: "Asha Patel", Email: "asha@example.com", Issued: "2026-12-01" },
      { Name: "Ravi Shah", Email: "ravi@example.com", Issued: "2026-12-02" },
    ]);
  });

  it("reads a .csv file", async () => {
    const file = new File(["Name,Email\nAsha Patel,asha@example.com\n"], "recipients.csv", { type: "text/csv" });
    const { headers, rows } = await parseUpload(file);
    expect(headers).toEqual(["Name", "Email"]);
    expect(rows).toEqual([{ Name: "Asha Patel", Email: "asha@example.com" }]);
  });
});
