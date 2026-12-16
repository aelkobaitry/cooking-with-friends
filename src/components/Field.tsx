import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'

interface FieldProps {
  label: string
  hint?: ReactNode
  error?: string
  // Announced politely as it changes; pass '' to keep the live region ready.
  status?: ReactNode
}

function useFieldIds(hint: ReactNode, error: string | undefined) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [error && errorId, hint && hintId].filter(Boolean).join(' ') || undefined
  return {
    hintId,
    errorId,
    control: { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy },
  }
}

function FieldShell({
  label,
  hint,
  error,
  status,
  ids,
  children,
}: FieldProps & { ids: ReturnType<typeof useFieldIds>; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={ids.control.id}>{label}</label>
      {children}
      {error && (
        <p className="field-error" id={ids.errorId}>
          {error}
        </p>
      )}
      {status !== undefined && (
        <p className="hint field-status" aria-live="polite">
          {status}
        </p>
      )}
      {hint && (
        <p className="hint" id={ids.hintId}>
          {hint}
        </p>
      )}
    </div>
  )
}

export function Field({
  label,
  hint,
  error,
  status,
  ...input
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const ids = useFieldIds(hint, error)
  return (
    <FieldShell label={label} hint={hint} error={error} status={status} ids={ids}>
      <input {...input} {...ids.control} className="input" />
    </FieldShell>
  )
}

export function TextAreaField({
  label,
  hint,
  error,
  ...textarea
}: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ids = useFieldIds(hint, error)
  return (
    <FieldShell label={label} hint={hint} error={error} ids={ids}>
      <textarea {...textarea} {...ids.control} className="input textarea" />
    </FieldShell>
  )
}
