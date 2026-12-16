import { describe, expect, it } from 'vitest'
import { checkLabel, checkPost, toLines, toSteps } from './post-rules'

const ok = {
  photos: 1,
  name: 'Shakshuka',
  category: 'mains',
  ingredients: '6 eggs\n1 onion',
  steps: 'Soften the onion.\nCrack in the eggs.',
  notes: '',
}

describe('toLines and toSteps', () => {
  it('trims lines and drops blank ones', () => {
    expect(toLines('  6 eggs \r\n\n 1 onion\n   ')).toEqual(['6 eggs', '1 onion'])
  })

  it('keeps numbers that belong to the step', () => {
    expect(
      toSteps('2-3 minutes per side\n1.5 hours later, stir\n1:1 water to rice\n350-375F oven'),
    ).toEqual([
      '2-3 minutes per side',
      '1.5 hours later, stir',
      '1:1 water to rice',
      '350-375F oven',
    ])
  })

  it('drops numbers people type in front of steps', () => {
    expect(toSteps('1. Boil water\n2) Add salt\nStep 3: Stir\n10 - Serve\n2 eggs, beaten')).toEqual(
      ['Boil water', 'Add salt', 'Stir', 'Serve', '2 eggs, beaten'],
    )
  })
})

describe('checkPost', () => {
  it('accepts a complete dish', () => {
    expect(checkPost(ok)).toEqual({})
  })

  it('needs photos, a name, a category, ingredients and steps', () => {
    expect(
      checkPost({ photos: 0, name: '  ', category: '', ingredients: '\n', steps: '1.', notes: '' }),
    ).toEqual({
      photos: 'Add at least one photo.',
      name: 'Enter the dish’s name.',
      category: 'Pick a category.',
      ingredients: 'Add at least one ingredient.',
      steps: 'Add at least one step.',
    })
  })

  it('keeps to the database’s limits', () => {
    expect(
      checkPost({
        ...ok,
        photos: 11,
        name: 'x'.repeat(81),
        ingredients: `salt\n${'y'.repeat(301)}`,
        steps: Array.from({ length: 101 }, (_, n) => `Step ${n}`).join('\n'),
        notes: 'z'.repeat(2001),
      }),
    ).toEqual({
      photos: 'Keep it to 10 photos or fewer.',
      name: 'Keep the name to 80 characters or fewer.',
      ingredients: 'Ingredient 2 is too long. Keep each to 300 characters or fewer.',
      steps: 'Keep it to 100 steps or fewer.',
      notes: 'Keep your notes to 2000 characters or fewer.',
    })
  })

  it('counts characters the way the database does', () => {
    expect(checkPost({ ...ok, name: '🍳'.repeat(80) })).toEqual({})
  })
})

describe('checkLabel', () => {
  it('needs a note on what changed, of at most 80 characters', () => {
    expect(checkLabel('  Less sugar ')).toBeUndefined()
    expect(checkLabel('x'.repeat(80))).toBeUndefined()
    expect(checkLabel('   ')).toBe('Say what you changed, like “less sugar”.')
    expect(checkLabel('x'.repeat(81))).toBe('Keep it to 80 characters or fewer.')
    // Characters, not UTF-16 units, as the database counts them.
    expect(checkLabel('🌶'.repeat(80))).toBeUndefined()
  })
})
