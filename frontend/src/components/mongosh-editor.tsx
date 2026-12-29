import * as React from "react"

import { highlightMongosh } from "@/lib/mongoshHighlight"
import { cn } from "@/lib/utils"

interface MongoshEditorProps {
  value: string
  onChange: (value: string) => void
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>
  placeholder?: string
  disabled?: boolean
  className?: string
  testId?: string
}

/** Highlighted mongosh script editor overlaying a transparent textarea. */
export function MongoshEditor({
  value,
  onChange,
  onKeyDown,
  placeholder,
  disabled,
  className,
  testId,
}: MongoshEditorProps) {
  const preRef = React.useRef<HTMLPreElement>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)
  const syncScroll = React.useCallback(() => {
    const pre = preRef.current
    const textarea = textareaRef.current
    if (!pre || !textarea) return
    pre.scrollTop = textarea.scrollTop
    pre.scrollLeft = textarea.scrollLeft
  }, [])
  return (
    <div
      className={cn(
        "border-input focus-within:ring-ring/50 relative overflow-hidden rounded-md border focus-within:ring-[3px]",
        className,
      )}
    >
      <pre
        ref={preRef}
        aria-hidden
        className="pointer-events-none absolute inset-0 m-0 overflow-hidden p-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap"
        dangerouslySetInnerHTML={{ __html: highlightMongosh(value) + "\n" }}
      />
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onScroll={syncScroll}
        placeholder={placeholder}
        disabled={disabled}
        spellCheck={false}
        data-testid={testId}
        className="relative block min-h-52 w-full resize-y bg-transparent p-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-transparent outline-none placeholder:text-muted-foreground selection:bg-primary/30 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
        style={{ caretColor: "var(--foreground)" }}
      />
    </div>
  )
}
