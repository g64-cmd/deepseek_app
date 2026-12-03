import { cloneElement, isValidElement, useEffect, useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useIsMobile } from '../../app/viewport.js'
import { useAnchoredPosition, useDelayedOpen } from './anchored.js'
import styles from './Tooltip.module.css'

export type TooltipPlacement = 'top' | 'bottom'

const ENTER_DELAY = 100

/**
 * 悬停 100ms 后出现，离开立即消失，移动端不显示。
 * 触发元素外包一层 display: contents，不影响布局。
 */
export const Tooltip = ({
  content,
  placement = 'top',
  closeOnClick = true,
  children,
}: {
  content: ReactNode
  placement?: TooltipPlacement
  closeOnClick?: boolean
  children: ReactNode
}) => {
  const isMobile = useIsMobile()
  const { open, setOpen, schedule, cancel } = useDelayedOpen()
  const tooltipId = useId()
  const visible = open && !isMobile && Boolean(content)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    visible,
    { side: placement, align: 'center', measureFirstChild: true, measureKey: content }
  )

  useEffect(() => () => cancel(), [cancel])
  useEffect(() => {
    if (!visible) {
      return
    }
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        event.stopImmediatePropagation()
        schedule(false, 0)
      }
    }
    document.addEventListener('keydown', dismiss, true)
    return () => document.removeEventListener('keydown', dismiss, true)
  }, [visible, schedule])

  // 滚动时收起提示。
  useEffect(() => {
    if (!open) {
      return
    }
    const onScroll = () => setOpen(false)
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [open, setOpen])

  useEffect(() => {
    const child = anchorRef.current?.firstElementChild
    if (!child) {
      return
    }
    const closeIfDisabled = () => {
      if (child.matches(':disabled')) {
        schedule(false, 0)
      }
    }
    const observer = new MutationObserver(closeIfDisabled)
    observer.observe(child, { attributes: true, attributeFilter: ['disabled'] })
    closeIfDisabled()
    return () => observer.disconnect()
  }, [anchorRef, schedule])

  const show = () => {
    if (
      !isMobile &&
      Boolean(content) &&
      !anchorRef.current?.firstElementChild?.matches(':disabled')
    ) {
      schedule(true, ENTER_DELAY)
    }
  }
  const trigger = isValidElement<{ 'aria-describedby'?: string }>(children)
    ? cloneElement(children, {
        'aria-describedby': visible
          ? [children.props['aria-describedby'], tooltipId].filter(Boolean).join(' ')
          : children.props['aria-describedby'],
      })
    : children

  return (
    <>
      <span
        ref={anchorRef}
        className={styles.trigger}
        onMouseEnter={show}
        onMouseLeave={() => schedule(false, 0)}
        onFocus={show}
        onBlur={() => schedule(false, 0)}
        onClick={() => {
          if (closeOnClick) {
            schedule(false, 0)
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && visible) {
            event.preventDefault()
            event.stopPropagation()
            schedule(false, 0)
          }
        }}
      >
        {trigger}
      </span>
      {visible
        ? createPortal(
            <div
              ref={floatingRef}
              role="tooltip"
              id={tooltipId}
              className={styles.tooltip}
              style={position ?? { top: 0, left: 0, visibility: 'hidden' }}
            >
              {content}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
