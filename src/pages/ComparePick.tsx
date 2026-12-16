import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import type { DataBackend } from '../lib/data'

/**
 * The parts of the "which was better?" screen shared by ranking a dish
 * (RankPage) and comparing two versions of one (CompareVersionsPage).
 */

/** A block that takes focus when it appears, after the button that led to it is gone. */
export function FocusOnShow({ children }: { children: ReactNode }) {
  const block = useRef<HTMLDivElement>(null)
  useEffect(() => block.current?.focus(), [])
  return (
    <div className="rank-body rank-focus" ref={block} tabIndex={-1}>
      {children}
    </div>
  )
}

/** One side of the question: a dish or version's photo, name and a short line. */
export function PickButton({
  name,
  meta,
  isNew = false,
  thumbPath,
  data,
  onPick,
}: {
  name: string
  meta: string
  isNew?: boolean
  thumbPath: string | null
  data: DataBackend
  onPick: (event: MouseEvent) => void
}) {
  return (
    // The label keeps the name and the line apart when read out ("Chili, New").
    <button className="rank-pick" type="button" aria-label={`${name}, ${meta}`} onClick={onPick}>
      <span className="rank-pick-photo">
        {thumbPath ? (
          <img src={data.photoUrl(thumbPath)} alt="" />
        ) : (
          <span className="rank-pick-initial" aria-hidden="true">
            {name.trim().charAt(0).toUpperCase()}
          </span>
        )}
      </span>
      <span className="rank-pick-name">{name}</span>
      <span className={isNew ? 'rank-pick-meta rank-pick-new' : 'rank-pick-meta'}>{meta}</span>
    </button>
  )
}
