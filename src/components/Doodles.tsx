import type { ReactNode } from 'react'

interface DoodleProps {
  className?: string
  size?: number
}

function Doodle({ className, size = 48, children }: DoodleProps & { children: ReactNode }) {
  return (
    <svg
      className={className ? `doodle ${className}` : 'doodle'}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function PotDoodle(props: DoodleProps) {
  return (
    <Doodle {...props}>
      <path className="doodle-steam" d="M17 14c-2.5-3 2.2-4.6 0-8.5M24 12.5c-2.5-3 2.2-4.6 0-8.5" />
      <path className="doodle-steam" d="M31 14c-2.5-3 2.2-4.6 0-8.5" />
      <path
        className="fill-tomato"
        d="M9.5 23h29l-2.2 14.2a4.5 4.5 0 0 1-4.4 3.8H16.1a4.5 4.5 0 0 1-4.4-3.8z"
      />
      <path className="fill-butter" d="M6 20c7.6-2.4 28.4-2.4 36 0v4c-7.6-2.2-28.4-2.2-36 0z" />
      <path d="M9.6 28.5H5.8M38.4 28.5h3.8" />
      <path className="doodle-shine" d="M15.5 28.5c-.2 2.4.3 4.6 1.4 6.4" />
    </Doodle>
  )
}

export function WhiskDoodle(props: DoodleProps) {
  return (
    <Doodle {...props}>
      <g transform="rotate(-24 24 24)">
        <path className="fill-butter" d="M21.6 29.5h4.8l.9 12.6a3.3 3.3 0 0 1-6.6 0z" />
        <path d="M24 29.5C13.8 24.6 14.6 5.4 24 4.5c9.4.9 10.2 20.1 0 25z" />
        <path d="M24 29.5c-4.6-5.4-4.8-19.6 0-25M24 29.5c4.6-5.4 4.8-19.6 0-25" />
      </g>
    </Doodle>
  )
}

export function SpoonDoodle(props: DoodleProps) {
  return (
    <Doodle {...props}>
      <g transform="rotate(32 24 24)">
        <path
          className="fill-mint"
          d="M24 3.5c4.6 0 7.6 4.3 7.6 8.8 0 4.9-3.4 8.2-7.6 8.2s-7.6-3.3-7.6-8.2c0-4.5 3-8.8 7.6-8.8z"
        />
        <path d="M24 20.5c-.4 6.3-.7 13-.2 21.5" />
        <path className="doodle-shine" d="M20.8 10.5c.4-2.2 1.5-3.4 3-3.8" />
      </g>
    </Doodle>
  )
}

export function SparklesDoodle(props: DoodleProps) {
  return (
    <Doodle {...props}>
      <path
        className="fill-butter"
        d="M19 5c1.1 7.4 3.2 9.6 10.6 10.7C22.2 16.8 20.1 19 19 26.4 17.9 19 15.8 16.8 8.4 15.7 15.8 14.6 17.9 12.4 19 5z"
      />
      <path
        className="fill-blush"
        d="M35 25.5c.7 4.4 2 5.7 6.3 6.4-4.3.7-5.6 2-6.3 6.4-.7-4.4-2-5.7-6.3-6.4 4.3-.7 5.6-2 6.3-6.4z"
      />
      <circle className="fill-ink" cx="13" cy="37" r="1.6" />
      <circle className="fill-ink" cx="38.5" cy="11" r="1.3" />
    </Doodle>
  )
}
