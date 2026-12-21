import { memo, useEffect, useState } from 'react'
import { loadAvatar, peekAvatar } from '../lib/avatarCache'

interface UserAvatarProps {
  userId: number
  username: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
}

const SIZE_MAP = { sm: 24, md: 32, lg: 48, xl: 80 } as const

function getInitials(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  const first = trimmed.charAt(0)
  return /[a-zA-Z]/.test(first) ? first.toUpperCase() : first
}

function getColor(userId: number): string {
  const hue = (Math.abs(userId) * 137.508) % 360
  return `hsl(${hue}, 50%, 50%)`
}

export default memo(function UserAvatar({ userId, username, size = 'md' }: UserAvatarProps) {
  const px = SIZE_MAP[size]
  const [imgSrc, setImgSrc] = useState<string | null>(() => peekAvatar(userId) ?? null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
    if (userId <= 0) {
      setImgSrc(null)
      setFailed(true)
      return
    }

    const cached = peekAvatar(userId)
    if (cached !== undefined) {
      setImgSrc(cached)
      return
    }

    let cancelled = false
    void loadAvatar(userId).then((url) => {
      if (cancelled) return
      setImgSrc(url)
      if (!url) setFailed(true)
    })
    return () => {
      cancelled = true
    }
  }, [userId])

  if (imgSrc && !failed) {
    return (
      <img
        src={imgSrc}
        alt={username}
        loading="lazy"
        decoding="async"
        style={{
          width: px,
          height: px,
          borderRadius: '50%',
          objectFit: 'cover',
          flexShrink: 0,
        }}
      />
    )
  }

  return (
    <div
      style={{
        width: px,
        height: px,
        borderRadius: '50%',
        background: getColor(userId),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#fff',
        fontSize: px * 0.4,
        fontWeight: 600,
        flexShrink: 0,
        userSelect: 'none',
      }}
    >
      {getInitials(username)}
    </div>
  )
})
