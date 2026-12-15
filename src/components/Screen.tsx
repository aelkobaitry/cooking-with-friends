import type { ReactNode } from 'react'

/** One screen: its page title and heading, then its content. */
export function Screen({
  title,
  hideTitle = false,
  children,
}: {
  title: string
  /** Keep the heading for screen readers only, where the design shows none. */
  hideTitle?: boolean
  children: ReactNode
}) {
  return (
    <section className="screen">
      <title>{`${title} · Cooking with Friends`}</title>
      <h1 className={hideTitle ? 'visually-hidden' : 'screen-title'}>{title}</h1>
      {children}
    </section>
  )
}
