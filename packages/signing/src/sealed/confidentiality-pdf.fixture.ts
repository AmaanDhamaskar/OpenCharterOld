// SPDX-License-Identifier: AGPL-3.0-or-later

/** A single-page PDF with a visible synthetic marker and a real xref table. */
export function markedFixturePdf(marker: string) {
  if (!/^[a-z0-9]{24,64}$/.test(marker)) {
    throw new Error("Invalid synthetic PDF marker.");
  }

  const stream = "BT /F1 12 Tf 20 80 Td (" + marker + ") Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 120] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  let pdf = "%PDF-1.7\n";
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, "0"));
    pdf += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
  }
  const xref = pdf.length;
  pdf += "xref\n0 6\n0000000000 65535 f \n";
  pdf += offsets.map((offset) => offset + " 00000 n \n").join("");
  pdf += "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return new TextEncoder().encode(pdf);
}
