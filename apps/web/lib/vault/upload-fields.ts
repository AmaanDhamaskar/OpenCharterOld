import { z } from "zod";
import { vaultVersionNumberSchema } from "./browse-inputs";

export const uploadFileLimit = 8 * 1024 * 1024;
export const vaultUploadTitleSchema = z
  .string()
  .min(1)
  .max(510, { abort: true })
  .refine(
    (value) =>
      [...value].length <= 255 &&
      !value.includes("\0") &&
      !/[\uD800-\uDFFF]/u.test(value) &&
      /[^ \t\n\r\v\f]/u.test(value),
  );

const receiptId = z.guid().refine((value) => value === value.toLowerCase());
export const vaultUploadReceiptSchema = z.strictObject({
  company_id: receiptId,
  document_id: receiptId,
  document_version_id: receiptId,
  version_number: vaultVersionNumberSchema,
  media_type: z.enum([
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ]),
  size_bytes: z.int().min(1).max(uploadFileLimit),
  created_at: z.iso
    .datetime({ offset: true })
    .refine(
      (value) =>
        !value.startsWith("0000-") &&
        /T\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(value),
    ),
  created_by: receiptId,
});
