"use client"

import * as React from "react"

import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

export interface FormFieldProps {
  /** Visible or screen-reader-only label text paired with the control via htmlFor/id. */
  label: React.ReactNode
  /** Optional explicit id; defaults to a stable React useId() value. */
  id?: string
  /** When true, visually hides the label while keeping it accessible to screen readers. */
  srOnlyLabel?: boolean
  /** Optional className for the outer wrapper div. */
  className?: string
  /** Optional className for the Label element. */
  labelClassName?: string
  /** Form control element or render function receiving the generated field id. */
  children:
    | React.ReactElement<{ id?: string }>
    | ((fieldId: string) => React.ReactNode)
}

function FormField({
  label,
  id,
  srOnlyLabel = false,
  className,
  labelClassName,
  children,
}: FormFieldProps) {
  const generatedId = React.useId()
  const fieldId = id ?? generatedId

  const control =
    typeof children === "function"
      ? children(fieldId)
      : React.cloneElement(children, { id: fieldId })

  return (
    <div className={className}>
      <Label
        htmlFor={fieldId}
        className={cn(srOnlyLabel && "sr-only", labelClassName)}
      >
        {label}
      </Label>
      {control}
    </div>
  )
}

export { FormField }
