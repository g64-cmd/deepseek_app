type Mermaid = typeof import('mermaid').default

let mermaidPromise: Promise<Mermaid> | null = null
let nextId = 0

/** 只保留 Mermaid 文本标签中的无属性换行；最终 SVG 仍在无脚本沙箱内。 */
export const sanitizeMermaid = (code: string) =>
  code.replace(/<(?!br\s*\/?>)(?=[a-z!/?])/gi, '&lt;')

export const mermaidDocument = (svg: string, dark: boolean) =>
  `<!doctype html><meta name="color-scheme" content="${dark ? 'dark' : 'light'}"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;overflow:hidden;background:transparent;color-scheme:${dark ? 'dark' : 'light'}}svg{display:block;max-width:100%;height:auto;margin:auto}</style>${svg}`

/** 用 SVG 的固有比例自适应高度，无需向沙箱开放脚本或同源访问。 */
export const mermaidDimensions = (svg: string) => {
  const values = /\bviewBox=["']([^"']+)["']/
    .exec(svg)?.[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const width = values?.[2]
  const height = values?.[3]
  const valid =
    width && height && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
  return valid
    ? { width, height, aspectRatio: `${width} / ${height}` }
    : { width: undefined, height: undefined, aspectRatio: '2 / 1' }
}

type RenderJob = {
  run: (mermaid: Mermaid) => Promise<string | null>
  isCancelled: () => boolean
  resolve: (svg: string | null) => void
  reject: (error: unknown) => void
}

// 串行执行初始化和绘制，避免不同图表互相覆盖 Mermaid 的全局配置。
// 库就绪前不挑选任务（首批请求先全部入队），随后从最新请求开始绘制：
// 滚动中新进入视口的图表先于预取的屏外图表；已取消（组件卸载）的任务
// 直接丢弃，不把串行名额让给不再需要的结果。
let pendingJobs: RenderJob[] = []
let running = false

const pump = async () => {
  if (running) {
    return
  }
  running = true
  try {
    const mermaid = await loadMermaid()
    for (;;) {
      let job = pendingJobs.at(-1)
      while (job && job.isCancelled()) {
        pendingJobs.pop()
        job.resolve(null)
        job = pendingJobs.at(-1)
      }
      if (!job) {
        break
      }
      pendingJobs.pop()
      try {
        job.resolve(await job.run(mermaid))
      } catch (error) {
        // 某张图失败不阻塞后续图表；调用方仍收到原始任务的错误。
        job.reject(error)
      }
    }
  } catch (error) {
    // 库加载失败：排队中的调用方全部收到同一错误；下次调用重新尝试加载。
    for (const job of pendingJobs.splice(0)) {
      job.reject(error)
    }
  } finally {
    running = false
  }
}

const loadMermaid = () => {
  mermaidPromise ??= import('mermaid')
    .then((module) => module.default)
    .catch((error: unknown) => {
      mermaidPromise = null
      throw error
    })
  return mermaidPromise
}

export const renderMermaid = (
  code: string,
  dark: boolean,
  isCancelled: () => boolean
): Promise<string | null> =>
  new Promise((resolve, reject) => {
    pendingJobs.push({
      isCancelled,
      resolve,
      reject,
      run: async (mermaid) => {
        if (isCancelled() || !code.trim()) {
          return null
        }

        mermaid.initialize({
          theme: dark ? 'dark' : 'default',
          securityLevel: 'strict',
          startOnLoad: false,
          suppressErrorRendering: true,
          htmlLabels: false,
          flowchart: { htmlLabels: false },
          themeCSS: '',
          fontFamily: 'sans-serif',
          altFontFamily: 'sans-serif',
          secure: [
            'secure',
            'securityLevel',
            'startOnLoad',
            'maxTextSize',
            'suppressErrorRendering',
            'maxEdges',
            'themeCSS',
            'fontFamily',
            'altFontFamily',
            'themeVariables',
            'htmlLabels',
            'flowchart',
          ],
        })

        const { svg } = await mermaid.render(
          `standalone-mermaid-${nextId++}`,
          sanitizeMermaid(code)
        )
        return isCancelled() ? null : svg
      },
    })
    void pump()
  })
