import { NextResponse } from "next/server";

export function GET() {
  const csv = [
    "Name,Email,Student ID,Course,Duration,Grade,Issue Date,Expiry Date",
    "John Smith,john.smith@example.com,STU-1001,Advanced Web Development,12 weeks,A,2026-08-10,2028-08-10",
    "Ava Patel,ava.patel@example.com,STU-1002,Advanced Web Development,12 weeks,A+,2026-08-10,2028-08-10",
    "Liam Chen,liam.chen@example.com,STU-1003,Advanced Web Development,12 weeks,B+,2026-08-10,2028-08-10",
  ].join("\n");
  return new NextResponse(csv, { headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="aiveera-bulk-sample.csv"' } });
}
