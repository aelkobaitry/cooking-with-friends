import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Field } from './Field'

describe('Field', () => {
  it('describes the input with its status only while the status says something and no error shows', () => {
    const { rerender } = render(<Field label="Username" hint="Letters and digits" status="" />)
    const input = screen.getByLabelText('Username')
    expect(input).toHaveAccessibleDescription('Letters and digits')

    rerender(<Field label="Username" hint="Letters and digits" status="ada is available" />)
    expect(input).toHaveAccessibleDescription('ada is available Letters and digits')

    rerender(
      <Field label="Username" hint="Letters and digits" error="Too short" status="Checking…" />,
    )
    expect(input).toHaveAccessibleDescription('Too short Letters and digits')
  })
})
