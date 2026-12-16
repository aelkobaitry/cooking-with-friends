import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'

interface FieldProps {
  label: string
  hint?: ReactNode
  error?: string
  // '' keeps the live region mounted so the first status is announced
  status?: ReactNode
}

function useFieldIds(hint: ReactNode, error: string | undefined, status?: ReactNode) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const statusId = `${id}-status`
  const hasStatus = status !== undefined && status !== null && status !== '' && status !== false
  const describedBy =
    [error && errorId, !error && hasStatus && statusId, hint && hintId].filter(Boolean).join(' ') ||
    undefined
  return {
    hintId,
    errorId,
    statusId,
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
        <p className="hint field-status" id={ids.statusId} aria-live="polite">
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
  const ids = useFieldIds(hint, error, status)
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
