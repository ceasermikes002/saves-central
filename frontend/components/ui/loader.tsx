'use client'

import type { CSSProperties, HTMLAttributes } from 'react'

import { cn } from '@/lib/utils'

export type LoaderVariant = 'dots'

export interface LoaderProps extends HTMLAttributes<HTMLDivElement> {
  variant?: LoaderVariant
  size?: number
  speed?: number
  label?: string
}

export function Loader({
  variant = 'dots',
  size = 32,
  speed = 1,
  label = 'Loading',
  className,
  style,
  ...props
}: LoaderProps) {
  const loaderStyle = {
    ...style,
    '--loader-size': `${size}px`,
    '--loader-speed': `${speed}s`,
  } as CSSProperties

  return (
    <div
      role="status"
      aria-label={label}
      className={cn('loader', `loader-${variant}`, className)}
      style={loaderStyle}
      {...props}
    >
      <span className="loader-dots__group" aria-hidden="true">
        <span className="loader-dots__dot" />
        <span className="loader-dots__dot" />
        <span className="loader-dots__dot" />
      </span>
    </div>
  )
}
