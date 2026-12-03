/** Small CDP transport using Node 24's built-in WebSocket. */
export class Cdp {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    this.listeners = new Map()
    this.waiters = new Set()
    this.closed = false
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      if (message.id) {
        const pending = this.pending.get(message.id)
        if (!pending) {
          return
        }
        clearTimeout(pending.timer)
        this.pending.delete(message.id)
        if (message.error) {
          pending.reject(new Error(JSON.stringify(message.error)))
        } else {
          pending.resolve(message.result)
        }
      } else {
        for (const listener of this.listeners.get(message.method) ?? []) {
          listener(message.params)
        }
      }
    })
    socket.addEventListener('close', () => {
      this.closed = true
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(new Error('CDP socket closed'))
      }
      this.pending.clear()
      for (const reject of this.waiters) {
        reject(new Error('CDP socket closed'))
      }
      this.waiters.clear()
    })
  }
  static async connect(url, timeoutMs = 30_000) {
    const socket = new WebSocket(url)
    try {
      await new Promise((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer)
          socket.removeEventListener('open', opened)
          socket.removeEventListener('error', failed)
          socket.removeEventListener('close', failed)
        }
        const opened = () => {
          cleanup()
          resolve()
        }
        const failed = () => {
          cleanup()
          reject(new Error('CDP connection failed'))
        }
        const timer = setTimeout(() => {
          cleanup()
          reject(new Error('CDP connection timed out'))
        }, timeoutMs)
        socket.addEventListener('open', opened)
        socket.addEventListener('error', failed)
        socket.addEventListener('close', failed)
      })
    } catch (error) {
      socket.close()
      throw error
    }
    return new Cdp(socket)
  }
  call(method, params = {}, timeoutMs = 240_000) {
    if (this.closed) {
      return Promise.reject(new Error('CDP connection closed'))
    }
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP timeout: ${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }
  once(method, timeoutMs = 30_000) {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error('CDP socket closed'))
        return
      }
      const cleanup = () => {
        clearTimeout(timer)
        this.listeners.get(method)?.delete(listener)
        this.waiters.delete(fail)
      }
      const fail = (error) => {
        cleanup()
        reject(error)
      }
      const listener = (params) => {
        cleanup()
        resolve(params)
      }
      const timer = setTimeout(() => fail(new Error(`CDP event timeout: ${method}`)), timeoutMs)
      if (!this.listeners.has(method)) {
        this.listeners.set(method, new Set())
      }
      this.listeners.get(method).add(listener)
      this.waiters.add(fail)
    })
  }
  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
      )
    }
    return result.result.value
  }
  close() {
    this.socket.close()
  }
}
