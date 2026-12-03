/** 所有外链共用的边界；WebView 的本地 origin 和虚拟文件路径不能作为外链打开。 */
export const isWebUrl = (value: string) => {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol)) {
      return false
    }
    if (typeof window !== 'undefined' && url.origin === window.location?.origin) {
      return false
    }
    // URL 会规范化整数、八进制和十六进制 IPv4，覆盖整个回环网段。
    const host = url.hostname.toLowerCase().replace(/\.$/, '')
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      /^127\./.test(host) ||
      host === '0.0.0.0' ||
      host === '[::]' ||
      host === '[::ffff:0:0]' ||
      host === '[::1]' ||
      /^\[::ffff:(?:127\.|7f)/.test(host)
    ) {
      return false
    }
    // 虚拟路径前缀只含 ASCII；逐字节检查，不要求外链路径采用 UTF-8（兼容 GBK 和裸 %）。
    const path = url.pathname
      .replace(/%([0-7][0-9a-f])/gi, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16))
      )
      .toLowerCase()
    return !/^\/+_capacitor_(?:file_\/|content_\/|http_interceptor_)/.test(path)
  } catch {
    return false
  }
}
