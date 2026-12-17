import type { ReactNode } from 'react'
import { PotDoodle, SparklesDoodle, SpoonDoodle, WhiskDoodle } from './Doodles'

const DOODLES = {
  pot: PotDoodle,
  whisk: WhiskDoodle,
  spoon: SpoonDoodle,
  sparkles: SparklesDoodle,
}

export function EmptyState({
  doodle = 'pot',
  small = false,
  children,
}: {
  doodle?: keyof typeof DOODLES
  small?: boolean
  children: ReactNode
}) {
  const Doodle = DOODLES[doodle]
  return (
    <div className={small ? 'empty-state empty-state-small' : 'empty-state'}>
      <Doodle className="empty-doodle" size={small ? 52 : 84} />
      {children}
    </div>
  )
}
