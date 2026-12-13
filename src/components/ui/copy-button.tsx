"use client"

import * as React from "react"
import { Check, Copy } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export interface CopyButtonProps
  extends Omit<React.ComponentProps<typeof Button>, "children" | "onClick"> {
  /** Text to copy to the clipboard. */
  text: string
  /** Required accessible name for the copy button (WCAG 4.1.2 / ARIA6 / ARIA14). */
  label: string
  /** Announcement spoken via aria-live="polite" after copying. */
  copiedLabel?: string
  /** Duration in ms to show the copied confirmation state. */
  timeout?: number
  /** Optional className applied to the Copy/Check icon. */
  iconClassName?: string
  /** Optional callback invoked after copying succeeds. */
  onCopied?: () => void
}

function CopyButton({
  text,
  label,
  copiedLabel,
  timeout = 2000,
  iconClassName,
  onCopied,
  variant = "ghost",
  size = "icon",
  className,
  title,
  ...props
}: CopyButtonProps) {
  const [copied, setCopied] = React.useState(false)
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(text)
      setCopied(true)
      onCopied?.()
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
      timerRef.current = setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, timeout)
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  const liveAnnouncement = copied ? (copiedLabel ?? `${label} copied`) : ""

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        aria-label={label}
        title={title ?? label}
        onClick={handleCopy}
        className={cn(
          "border border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white focus-visible:ring-white/40 cursor-pointer",
          className
        )}
        {...props}
      >
        {copied ? (
          <Check aria-hidden="true" className={cn("size-4", iconClassName)} />
        ) : (
          <Copy aria-hidden="true" className={cn("size-4", iconClassName)} />
        )}
      </Button>
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {liveAnnouncement}
      </span>
    </>
  )
}

export { CopyButton }
