import clsx from 'clsx'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { IconToastError16 } from './icons.js'
import { useToast } from './toastState.js'
import styles from './Toast.module.css'

export const Toast = () => {
  const t = useTranslate()
  const { id, message } = useToast()
  const error = typeof message === 'object' && message?.type === 'error'
  return createPortal(
    <div role="status" aria-live="polite" aria-atomic="true" data-app-live-region="toast">
      {message ? (
        <div key={id} className={clsx(styles.toast, error && styles.error)}>
          {error ? (
            <span className={styles.icon}>
              <IconToastError16 />
            </span>
          ) : null}
          <span>
            {typeof message === 'string' ? message : t(message.key, message.params)}
            {typeof message !== 'string' && message.link ? (
              <a className={styles.link} href={message.link.href} target="_blank" rel="noreferrer">
                {t(message.link.key)}
              </a>
            ) : null}
          </span>
        </div>
      ) : null}
    </div>,
    document.body
  )
}
