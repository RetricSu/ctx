export function optionalNullableText(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`${label} must be text`);
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function optionalEnum<T extends string>(value: unknown, allowed: readonly T[], label: string): T | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new Error(`${label} must be ${allowed.join(", ")}`);
  }
  return value as T;
}
