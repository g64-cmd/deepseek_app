import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ensureKatex, getLoadedKatex, type Katex } from '../../services/markdown/katex.js'
import { useRichGate } from '../messages/richGate.js'

/** renderToString 外层包裹的标签，组件自己渲染外层，这里切掉 */
const KATEX_WRAPPER = {
  inline: ['<span class="katex">', '</span>'],
  display: ['<span class="katex-display"><span class="katex">', '</span></span>'],
} as const

type MathHtmlResult = {
  html: string
  renderMode: 'katex' | 'fallback'
  pending?: boolean
}

/** KaTeX 渲染公式；出错时保留上次成功的结果（流式中公式未写完），没有则展示原文 */
const useMathHtml = (
  input: string,
  isInline: boolean,
  enabled = true,
  loading = false
): MathHtmlResult => {
  const previousResultRef = useRef<MathHtmlResult | null>(null)
  const cachedKatex = enabled ? getLoadedKatex() : null
  const [loadedKatex, setKatex] = useState<Katex | null>(cachedKatex)
  const katex = loadedKatex ?? cachedKatex
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!enabled || katex) {
      return
    }
    let cancelled = false
    const accept = (loaded: Katex) => {
      if (!cancelled) {
        setKatex(loaded)
      }
    }
    const loaded = ensureKatex()
    if (!(loaded instanceof Promise)) {
      accept(loaded)
      return
    }
    loaded.then(accept).catch(() => {
      if (!cancelled) {
        setFailed(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [enabled, katex])

  return useMemo((): MathHtmlResult => {
    if (!enabled) {
      // 屏外（未进入预取范围）不执行排版，保留可读 TeX 原文
      return { html: input, renderMode: 'fallback', pending: true }
    }
    if (!katex) {
      return { html: input, renderMode: 'fallback', pending: !failed }
    }
    try {
      const [prefix, suffix] = KATEX_WRAPPER[isInline ? 'inline' : 'display']
      const html = katex
        .renderToString(input, {
          throwOnError: true,
          strict: false,
          displayMode: !isInline,
          maxSize: 10,
        })
        .slice(prefix.length, -suffix.length)
      const result = { html, renderMode: 'katex' } as const
      previousResultRef.current = result
      return result
    } catch {
      return (loading ? previousResultRef.current : null) ?? { html: input, renderMode: 'fallback' }
    }
  }, [input, isInline, katex, enabled, loading, failed])
}

/** 展示公式；已结束回答中屏外保留 TeX 原文，进入视口预取范围后再排版 */
export const MathBlock = memo(function MathBlock({
  value,
  loading = false,
}: {
  value: string
  loading?: boolean
}) {
  const gate = useRichGate(!loading)
  const { html, renderMode, pending } = useMathHtml(value, false, gate.active, loading)
  if (renderMode === 'fallback') {
    return (
      <p
        ref={gate.setElement}
        className="ds-markdown-paragraph"
        data-rich-kind="math"
        data-rich-ready={pending ? 'false' : 'error'}
        data-rich-gated={pending && !gate.active ? 'true' : undefined}
        onFocus={gate.activate}
      >
        {html}
      </p>
    )
  }
  return (
    <span className="katex-display ds-markdown-math" data-rich-kind="math" data-rich-ready="true">
      <span className="katex" dangerouslySetInnerHTML={{ __html: html }}></span>
    </span>
  )
})

export const InlineMath = memo(function InlineMath({ value }: { value: string }) {
  const { html, renderMode } = useMathHtml(value, true)
  if (renderMode === 'fallback') {
    return html
  }
  return <span className="katex" dangerouslySetInnerHTML={{ __html: html }}></span>
})
