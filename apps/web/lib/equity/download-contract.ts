export const downloadEndpoint = "/api/equity/download";

export const downloadFormats = {
  ocf: { name: "equity-ocf.zip", mediaType: "application/zip" },
  csv: { name: "equity.csv", mediaType: "text/csv; charset=utf-8" },
} as const;

export type DownloadFormat = keyof typeof downloadFormats;
