import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'

interface FieldProps {
  label: string
  /** Help shown under the field and read with it. */
  hint?: ReactNode
  /** Shown under the field, read with it, and marks it invalid. */
  error?: string
}

/** Ids and ARIA attributes that tie a control to its hint and error. */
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

/** The label, hint and error around a form control. */
function FieldShell({
  label,
  hint,
  error,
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
  ...input
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const ids = useFieldIds(hint, error)
  return (
    <FieldShell label={label} hint={hint} error={error} ids={ids}>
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
