/** Keep spreadsheet apps from evaluating attacker-controlled values. */
export function csvSafe(value: string): string {
  if (!value) return value
  switch (value[0]) {
    case "=":
    case "+":
    case "@":
    case "\t":
    case "\r":
      return `'${value}`
    case "-":
      return value.length > 1 && value[1] >= "0" && value[1] <= "9" ? value : `'${value}`
    default:
      return value
  }
}

/** Quote one CSV field when it contains a delimiter, quote or line break. */
export function csvField(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}
