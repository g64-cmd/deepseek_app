import { useTranslate } from '../../i18n/index.js'
import { memo, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import Prism from 'prismjs'
import {
  getHighlightLang,
  isHighlightLoaded,
  loadHighlight,
} from '../../services/markdown/highlight.js'
import { useRichGate } from '../messages/richGate.js'
import { IconCheckOutline16, IconCopyOutline16 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { copyText } from '../../utils/clipboard.js'
import { MermaidDiagram } from './MermaidDiagram.js'
import styles from './CodeBlock.module.css'

/** 代码块标题栏：左侧语言名，右侧复制 */
const CodeInfoRow = ({
  code,
  infostring,
  showDiagram,
  onToggleDiagram,
}: {
  code: string
  infostring: string
  showDiagram: boolean
  onToggleDiagram?: () => void
}) => {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timerRef.current), [])
  return (
    <div className={styles.container}>
      {onToggleDiagram ? (
        <div className="md-code-block-switch" aria-label={t('mermaidSwitchLabel')}>
          <button
            type="button"
            className={styles.button}
            aria-pressed={showDiagram}
            onClick={() => !showDiagram && onToggleDiagram()}
          >
            {t('mermaidDiagram')}
          </button>
          <button
            type="button"
            className={styles.button}
            aria-pressed={!showDiagram}
            onClick={() => showDiagram && onToggleDiagram()}
          >
            {t('mermaidCode')}
          </button>
        </div>
      ) : (
        <span className={styles.name}>{infostring}</span>
      )}
      <button
        type="button"
        className={styles.button}
        onClick={async () => {
          if (!(await copyText(code))) {
            showToast({ key: 'copyFailed' })
            return
          }
          setCopied(true)
          clearTimeout(timerRef.current)
          timerRef.current = setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
        <span>{t(copied ? 'copied' : 'copy')}</span>
      </button>
    </div>
  )
}

/**
 * 代码块：语言包按需加载，不支持或尚未加载的语言按纯文本显示。
 * 已结束回答中的块进入视口预取范围前保留源码原文，不执行高亮/语言包加载/图表绘制。
 */
export const CodeBlock = memo(function CodeBlock({
  code,
  infostring,
  loading = false,
}: {
  code: string
  infostring: string
  loading?: boolean
}) {
  const isMermaid = infostring.trim().toLowerCase() === 'mermaid'
  const [showDiagram, setShowDiagram] = useState(true)
  // 语言包注册在全局 Prism 上，每次渲染直接判断；加载完成后触发一次重渲染
  const rerender = useReducer((n: number) => n + 1, 0)[1]
  const diagram = isMermaid && showDiagram
  const lang = diagram ? null : getHighlightLang(infostring)
  const loaded = lang !== null && isHighlightLoaded(lang)
  // 门控只针对有真实成本的形态：图表模式或真实高亮语言；纯文本无增强成本。
  const gateable = (isMermaid && showDiagram) || lang !== null
  const gate = useRichGate(!loading && gateable)
  useEffect(() => {
    if (!gate.active || lang === null || loaded) {
      return
    }
    let unmounted = false
    loadHighlight(lang)
      .then(() => {
        if (!unmounted) {
          rerender()
        }
      })
      .catch(() => {})
    return () => {
      unmounted = true
    }
  }, [gate.active, lang, loaded, rerender])
  const renderedHtml = useMemo(() => {
    if (!gate.active || diagram) {
      return null
    }
    const name = lang !== null && loaded ? lang : 'plaintext'
    return Prism.highlight(code, Prism.languages[name], name)
  }, [gate.active, code, lang, loaded, diagram])
  return (
    <div
      ref={gate.setElement}
      className="md-code-block"
      data-rich-kind={isMermaid && showDiagram ? 'mermaid-code' : 'code'}
      data-rich-ready={!gate.active ? 'false' : lang === null || loaded ? 'true' : 'false'}
      data-rich-gated={!gate.active ? 'true' : undefined}
      onFocus={gate.activate}
    >
      <div className="md-code-block-banner">
        <CodeInfoRow
          code={code}
          infostring={infostring}
          showDiagram={showDiagram}
          onToggleDiagram={isMermaid ? () => setShowDiagram((show) => !show) : undefined}
        />
      </div>
      {isMermaid && showDiagram ? (
        gate.active ? (
          <MermaidDiagram code={code} loading={loading} />
        ) : (
          // 屏外图表保留可读源码，进入预取范围后再挂载绘制。
          <pre>{code}</pre>
        )
      ) : renderedHtml !== null ? (
        <pre dangerouslySetInnerHTML={{ __html: renderedHtml }}></pre>
      ) : (
        <pre>{code}</pre>
      )}
    </div>
  )
})
