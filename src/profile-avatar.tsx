import { useEffect, useState } from 'react'
import { UserCircle } from '@phosphor-icons/react'

export function ProfileAvatar({ src, size = 32 }: { src?: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  return (
    <span className="profile-avatar" aria-hidden="true" style={{ width: size, height: size }}>
      {src && !failed ? (
        <img alt="" src={src} onError={() => setFailed(true)} />
      ) : (
        <UserCircle size={size} />
      )}
    </span>
  )
}

export async function profileImage(file: File) {
  if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024)
    throw Error('8 MB以下の画像を選んでください。')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (
      !image.naturalWidth ||
      !image.naturalHeight ||
      image.naturalWidth * image.naturalHeight > 64_000_000
    )
      throw Error('画像を読み込めませんでした。')
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 128
    const c = canvas.getContext('2d')
    if (!c) throw Error('画像を読み込めませんでした。')
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    c.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      128,
      128,
    )
    let result = canvas.toDataURL('image/png')
    if (result.length > 90000) {
      canvas.width = 96
      canvas.height = 96
      canvas
        .getContext('2d')!
        .drawImage(
          image,
          (image.naturalWidth - side) / 2,
          (image.naturalHeight - side) / 2,
          side,
          side,
          0,
          0,
          96,
          96,
        )
      result = canvas.toDataURL('image/png')
    }
    return result
  } finally {
    URL.revokeObjectURL(url)
  }
}
