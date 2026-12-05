import { cn } from "@/lib/utils"

interface LogoProps {
  className?: string
  /** Accessible name; pass null when the wordmark is displayed next to it. */
  label?: string | null
}

/**
 * MongoUI mark: a database cylinder on a solid rounded tile.
 *
 * The mark scales from the 28px sidebar tile to the welcome hero without
 * changing shape; callers only set the size (and optionally a larger shadow).
 */
export function Logo({ className, label = "MongoUI" }: LogoProps) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label ? undefined : true}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[28%] bg-primary text-primary-foreground shadow-sm",
        className,
      )}
    >
      <svg
        viewBox="0 0 32 32"
        className="size-[78%]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.3"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <ellipse cx="16" cy="8.8" rx="7.8" ry="2.5" />
        <path d="M8.2 8.8v9.9c0 1.4 3.5 2.5 7.8 2.5s7.8-1.1 7.8-2.5V8.8" />
        <path d="M8.2 13.7c0 1.4 3.5 2.5 7.8 2.5s7.8-1.1 7.8-2.5" />
      </svg>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 ring-1 ring-white/15 ring-inset"
      />
    </span>
  )
}
