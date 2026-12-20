// Copyright 2026 Rimantas Zukaitis

/** The value of a URL parameter when it is one of `allowed`, else `fallback`. */
export function pickParam<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}
