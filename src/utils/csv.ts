/**
 * One CSV cell. Text is quoted when it holds a comma, quote or line break, and
 * text that starts with = + - @ (or a tab or carriage return) gets a leading
 * apostrophe so a spreadsheet shows it as text instead of running it as a formula.
 * Numbers are written as they are.
 */
export function toCsvValue(value: string | number): string {
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
