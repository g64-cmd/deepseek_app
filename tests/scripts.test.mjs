import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Cdp } from '../scripts/perf/cdp.mjs'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

test('CDP event waiters reject on close, time out and remove listeners', async () => {
  const socket = new EventTarget()
  socket.send = () => {}
  socket.close = () => socket.dispatchEvent(new Event('close'))
  const client = new Cdp(socket)
  const first = assert.rejects(client.once('Page.loadEventFired'), /socket closed/)
  const second = assert.rejects(client.once('Runtime.consoleAPICalled'), /socket closed/)
  socket.close()
  await Promise.all([first, second])
  assert.equal(client.waiters.size, 0)
  assert.equal(
    [...client.listeners.values()].every((set) => set.size === 0),
    true
  )
  await assert.rejects(client.once('Page.loadEventFired'), /socket closed/)
  await assert.rejects(client.call('Runtime.evaluate'), /connection closed/)
  assert.equal(client.pending.size, 0)
  const timeoutClient = new Cdp(new EventTarget())
  await assert.rejects(timeoutClient.once('never', 5), /event timeout/)
  assert.equal(timeoutClient.waiters.size, 0)
  const originalWebSocket = globalThis.WebSocket
  let closed = false
  globalThis.WebSocket = class extends EventTarget {
    close() {
      closed = true
    }
  }
  try {
    await assert.rejects(Cdp.connect('ws://fixture.invalid', 5), /connection timed out/)
    assert.equal(closed, true)
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('legacy scroll probe reports slow-tail FPS from the 95th frame interval without Infinity', async () => {
  const source = await readFile(new URL('../scripts/perf-seed.js', import.meta.url), 'utf8')
  for (const [timestamps, median, tail] of [
    [[10, 20, 30, 40, 140], 100, 10],
    [[0, 0, 0], 0, 0],
  ]) {
    let now = 0,
      index = 0
    const element = { scrollHeight: 5000, clientHeight: 500, scrollTop: 0 }
    const context = {
      window: {},
      console: { log() {} },
      document: { querySelectorAll: () => [element] },
      performance: { now: () => now },
      setTimeout: (callback) => {
        queueMicrotask(callback)
        return 1
      },
      requestAnimationFrame: (callback) => {
        if (index < timestamps.length) now = timestamps[index++]
        else element.scrollTop = 0
        queueMicrotask(callback)
      },
    }
    vm.runInNewContext(source, context)
    const result = await context.window.perfMeasure.scrollPass(100000)
    assert.equal(result.fpsMedian, median)
    assert.equal(result.fpsP95, tail)
  }
})
