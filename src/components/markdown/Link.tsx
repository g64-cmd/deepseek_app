import type { Image, Link as LinkNode } from 'mdast'
import { memo, type ReactNode } from 'react'
import { isWebUrl } from '../../utils/url.js'

const sanitizeUrl = (url: string) => {
  // 如果URL没有协议，添加默认的https协议
  url = url.trim()
  if (url && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) && !url.startsWith('/')) {
    url = `https://${url}`
  }

  try {
    const parsedUrl = new URL(url)
    if (isWebUrl(parsedUrl.toString())) {
      return parsedUrl.toString()
    }
    return undefined
  } catch {
    return undefined
  }
}

export const Link = memo(function Link({
  node,
  children,
}: {
  node: LinkNode
  children: ReactNode
}) {
  // 页内锚点显示链接文字。
  if (node.url.startsWith('#')) {
    return children
  }

  // 邮件地址显示链接文字。
  if (/^mailto:/i.test(node.url)) {
    return children
  }

  // URL 解析失败时 href 为空，链接文字仍可显示。
  const href = sanitizeUrl(node.url)
  if (!href) {
    return children
  }

  return (
    <a href={href} title={node.title || undefined} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
})

/** Markdown 图片显示为指向图片地址的链接 */
export function ImageAsLink({ node }: { node: Image }) {
  const url = sanitizeUrl(node.url)
  if (!url) {
    return node.alt || node.url
  }
  return (
    <a href={url} title={node.title ?? ''} target="_blank" rel="noreferrer">
      {url}
    </a>
  )
}
