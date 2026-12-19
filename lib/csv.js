export function csvCell(value) {
  const raw = String(value ?? "");
  const safe = typeof value !== "number" && /^[\s\uFEFF]*[=+\-@\t\r\n＝＋－＠]/u.test(raw)
    ? "'" + raw
    : raw;
  return quoteCsvText(safe);
}

// Callers apply their export-specific formula protection first.
export function quoteCsvText(text) {
  return '"' + text.replaceAll('"', '""') + '"';
}
