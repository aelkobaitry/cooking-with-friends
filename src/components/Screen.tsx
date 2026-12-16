import type { ReactNode } from 'react'

export function Screen({
  title,
  hideTitle = false,
  children,
}: {
  title: string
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
