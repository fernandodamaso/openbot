const DOWNLOAD_KEPT_MS = 60_000;

function isFormula(value: string): boolean {
  return /^[=+@\t\r]/u.test(value) || (value.startsWith("-") && !Number.isFinite(Number(value)));
}

function csvCell(raw: string): string {
  const value = isFormula(raw) ? `'${raw}` : raw;
  return /[",\r\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function csvText(rows: readonly (readonly string[])[]): string {
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

export function downloadCsv(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_KEPT_MS);
}
