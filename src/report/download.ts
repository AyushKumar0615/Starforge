// Saves a file locally in the browser (no upload anywhere).
export function downloadFile(name: string, data: string | Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type })), a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const reportFileName = (layoutName: string, ext: string) => `${layoutName.replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "habitat"}-audit-report.${ext}`;
