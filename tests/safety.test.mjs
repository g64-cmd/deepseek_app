import assert from 'node:assert/strict'
import path from 'node:path'
import { before, after, test } from 'node:test'
import { zipSync, strToU8 } from 'fflate'
import { compile, root } from './helpers/compile.mjs'

const keys = ['window', 'localStorage', 'fetch', 'AudioContext', 'navigator']
const globals = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
let api
before(async () => {
  globalThis.window = { location: { origin: 'https://localhost' } }
  const storage = new Map()
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  }
  api = await compile(
    './tests/helpers/entries/safety.tsx',
    'safety',
    new Map([
      [
        path.join(root, 'src/platform/secureStorage.js'),
        path.join(root, 'tests/helpers/runtime/secure-storage.cjs'),
      ],
    ])
  )
})
after(() => {
  api?.stopReadAloud()
  for (const [key, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
})

test('external URLs reject same origin, loopback aliases, schemes and Capacitor paths', () => {
  for (const url of [
    'https://localhost/path',
    'http://LOCALHOST./',
    'http://127.1/',
    'http://0x7f000001/',
    'http://[::1]/',
    'http://0.0.0.0/',
    'http://[::]/',
    'http://[::ffff:0.0.0.0]/',
    'http://[::ffff:0:0]/',
    'javascript:80/x',
    'MAILTO:a@example.com',
    'https://example.com/_capacitor_file_/secret',
    'https://example.com/%5fcapacitor_content_/x',
    'https://example.com/_capacitor_http_interceptor_?u=x',
    'https://example.com/%2f_capacitor_file_/x',
    'https://example.com/%5fcapacitor_file_%2fx',
    'https://example.com/%5fcapacitor_content_%2Fx/%D6%D0',
    'https://example.com/%5fcapacitor_http_interceptor_%GG',
  ]) {
    assert.equal(api.isWebUrl(url), false, url)
  }
  assert.equal(api.isWebUrl('https://example.com/article'), true)
  for (const url of [
    'https://example.com/%D6%D0%CE%C4',
    'https://example.com/100%/article',
    'https://example.com/%GG',
  ]) {
    assert.equal(api.isWebUrl(url), true, url)
  }
  window.location.origin = 'https://app.example.com'
  assert.equal(api.isWebUrl('https://app.example.com/path'), false)
  window.location.origin = 'https://localhost'
})

test('Markdown links never reinterpret arbitrary schemes and disabled images become text', () => {
  const html = (component, node) =>
    api.renderToStaticMarkup(api.createElement(component, { node }, 'label'))
  for (const url of ['javascript:80/x', 'MAILTO:a@example.com', 'https://localhost/']) {
    assert.equal(html(api.Link, { url }), 'label')
    assert.equal(html(api.ImageAsLink, { url, alt: 'image' }), 'image')
  }
  assert.equal(html(api.ImageAsLink, { url: '', alt: 'description' }), 'description')
  assert.match(html(api.Link, { url: 'example.com' }), /href="https:\/\/example.com\/"/)
  const ast = api.toMdAst('![image](https://example.com/a.png)', { disableLink: true })
  assert.deepEqual(ast.children[0].children, [{ type: 'text', value: 'image' }])
})

const archive = (entries, options) => new File([zipSync(entries, options)], 'fixture.zip')

// 只压缩一份原件，复制 ZIP 记录即可构造多条目炸弹，不分配 1 GiB 原始输入。
const repeatedDeflate = (count, entryBytes) => {
  const template = zipSync({ 'files/0000': new Uint8Array(entryBytes) })
  const directory = new DataView(template.buffer).getUint32(template.length - 6, true)
  const local = template.slice(0, directory),
    central = template.slice(directory, -22)
  const parts = [],
    headers = []
  for (let n = 0; n < count; n++) {
    const name = new TextEncoder().encode(`files/${String(n).padStart(4, '0')}`)
    const item = local.slice(),
      header = central.slice()
    item.set(name, 30)
    header.set(name, 46)
    new DataView(header.buffer).setUint32(42, n * local.length, true)
    parts.push(item)
    headers.push(header)
  }
  const end = template.slice(-22),
    view = new DataView(end.buffer)
  view.setUint16(8, count, true)
  view.setUint16(10, count, true)
  view.setUint32(12, count * central.length, true)
  view.setUint32(16, count * local.length, true)
  return new File([...parts, ...headers, end], 'many.zip')
}

test('DEFLATE rejects 1024 one-MiB zeros and aggregate inflation below the per-entry grace window', async () => {
  for (const size of [1024 * 1024, 64 * 1024]) {
    const file = repeatedDeflate(1024, size)
    assert.ok(file.size < 2 * 1024 * 1024)
    await assert.rejects(api.readArchive(file).next(), api.ArchiveError)
  }
})

test('DEFLATE rejects empty compressed payloads and excessive compressed metadata before reading them', async () => {
  for (const compressedSize of [0, 2 * 65536 + 65536 + 1]) {
    const bytes = zipSync({ 'manifest.json': strToU8('{}') })
    const view = new DataView(bytes.buffer)
    const central = view.getUint32(bytes.length - 6, true)
    view.setUint32(18, compressedSize, true)
    view.setUint32(central + 20, compressedSize, true)
    await assert.rejects(
      api.readArchive(new File([bytes], 'metadata.zip')).next(),
      api.ArchiveError
    )
  }
})

test('STORE preflight accepts eleven 100-MiB entries without applying the DEFLATE aggregate budget', async () => {
  const segments = [],
    headers = []
  let offset = 0
  for (let n = 0; n < 11; n++) {
    const name = new TextEncoder().encode(`files/${n}`)
    const local = new Uint8Array(30 + name.length),
      central = new Uint8Array(46 + name.length)
    const lv = new DataView(local.buffer),
      cv = new DataView(central.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(26, name.length, true)
    lv.setUint32(18, 100 * 1024 * 1024, true)
    lv.setUint32(22, 100 * 1024 * 1024, true)
    local.set(name, 30)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(20, 100 * 1024 * 1024, true)
    cv.setUint32(24, 100 * 1024 * 1024, true)
    cv.setUint32(42, offset, true)
    central.set(name, 46)
    segments.push({ offset, bytes: local })
    headers.push(central)
    offset += local.length + 100 * 1024 * 1024
  }
  const centralSize = headers.reduce((total, bytes) => total + bytes.length, 0)
  let cursor = offset
  for (const bytes of headers) {
    segments.push({ offset: cursor, bytes })
    cursor += bytes.length
  }
  const end = new Uint8Array(22),
    ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, 11, true)
  ev.setUint16(10, 11, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  segments.push({ offset: cursor, bytes: end })
  // 稀疏文件只提供目录/头；本例验证读目录的容量策略，不读取 1.1 GiB 正文。
  const sparse = {
    size: cursor + 22,
    slice(start, stop) {
      const bytes = new Uint8Array(stop - start)
      for (const part of segments) {
        const from = Math.max(start, part.offset),
          to = Math.min(stop, part.offset + part.bytes.length)
        if (from < to)
          bytes.set(part.bytes.subarray(from - part.offset, to - part.offset), from - start)
      }
      return new Blob([bytes])
    },
  }
  const reader = api.readArchive(sparse)
  assert.equal((await reader.next()).value.size, 100 * 1024 * 1024)
  await reader.return()
})
test('ZIP declared limits are enforced before format confirmation, including later entries', async () => {
  const file = archive({
    'manifest.json': strToU8('{}'),
    'files/bomb': new Uint8Array(2 * 1024 * 1024),
  })
  await assert.rejects(
    api.checkArchiveFormat(file),
    (error) => error instanceof api.BackupError && error.key === 'backupIncomplete'
  )
  await assert.rejects(
    api.checkArchiveFormat(archive({ 'manifest.json': new Uint8Array(65537) }, { level: 0 })),
    api.BackupError
  )
})

test('ZIP path traversal, corrupt UTF-8 and corrupt DEFLATE are localized ArchiveErrors', async () => {
  const consume = async (file) => {
    for await (const entry of api.readArchive(file)) await api.skipEntry(entry)
  }
  await assert.rejects(consume(archive({ '../escape': strToU8('x') })), api.ArchiveError)
  const bytes = zipSync({ x: strToU8('hello world') })
  const central = bytes.findIndex(
    (_, i) => bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 1 && bytes[i + 3] === 2
  )
  const invalidName = bytes.slice()
  invalidName[6] |= 0
  invalidName[7] |= 8
  invalidName[central + 9] |= 8
  invalidName[30] = invalidName[central + 46] = 0xff
  await assert.rejects(consume(new File([invalidName], 'invalid.zip')), api.ArchiveError)
  const corrupt = bytes.slice()
  corrupt[31] = 7
  await assert.rejects(consume(new File([corrupt], 'corrupt.zip')), api.ArchiveError)
})

test('skipping a ZIP entry still enforces its actual inflated byte count', async () => {
  const bytes = zipSync({ 'files/underdeclared': new Uint8Array(10000) })
  const directory = bytes.findIndex(
    (_, i) => bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 1 && bytes[i + 3] === 2
  )
  const view = new DataView(bytes.buffer)
  view.setUint32(22, 1, true)
  view.setUint32(directory + 24, 1, true)
  const consume = async () => {
    for await (const entry of api.readArchive(new File([bytes], 'underdeclared.zip')))
      await api.skipEntry(entry)
  }
  await assert.rejects(consume(), api.ArchiveError)
})

test('SSE handles split UTF-8, split CRLF, comments and a pre-aborted reader', async () => {
  const bytes = new TextEncoder().encode(
    ': keepalive\r\nid: 7\r\nevent: delta\r\ndata: 鲸\r\ndata: chat\r\n\r\n'
  )
  const stream = new ReadableStream({
    start(c) {
      for (const byte of bytes) c.enqueue(Uint8Array.of(byte))
      c.close()
    },
  })
  const events = []
  for await (const event of api.readServerSentEvents(stream)) events.push(event)
  assert.deepEqual(events, [{ event: 'delta', data: '鲸\nchat', lastEventId: '7' }])
  const controller = new AbortController()
  controller.abort(new Error('cancelled'))
  let cancelled = false
  const pending = new ReadableStream({
    cancel() {
      cancelled = true
    },
  })
  await assert.rejects(async () => {
    for await (const event of api.readServerSentEvents(pending, controller.signal))
      assert.fail(event)
  }, /cancelled/)
  assert.equal(cancelled, true)
})

test('usage and upload responses reject malformed protocol values', async () => {
  const usage = {
    input_tokens: 1,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    output_tokens: 1,
  }
  const event = (value) =>
    api.readMessageEvent({ type: 'message_start', message: { usage: value } }).message.usage
  assert.deepEqual(event(usage), usage)
  for (const tool of [{}, { web_search_requests: 0 }, { tool_search: 0 }]) {
    assert.equal(event({ ...usage, server_tool_use: tool }), undefined)
  }
  const extended = {
    ...usage,
    server_tool_use: { web_search_requests: 0, tool_search: 1, future_note: 'compatible' },
  }
  assert.deepEqual(event(extended), extended)
  for (const value of [-1, Infinity, NaN]) {
    assert.equal(event({ ...usage, output_tokens: value }), undefined)
    assert.equal(event({ ...usage, server_tool_use: { web_search_requests: value } }), undefined)
  }
  assert.equal(api.readMessageEvent({ type: 'content_block_delta', index: -1, delta: {} }), null)
  globalThis.fetch = async () => Response.json({ id: '  ' })
  await assert.rejects(
    api.uploadFile('fixture', new File(['x'], 'x.txt'), 'text'),
    (error) => error instanceof api.ApiError && error.kind === 'protocol'
  )
  assert.equal(api.classifyApiError(new api.ApiError('http', 'fixture', 401)), 'unauthorized')
})

test('Mermaid sandbox document blocks network resources and preserves SVG sizing', () => {
  const doc = api.mermaidDocument('<svg viewBox="0 0 600 300"></svg>', true)
  assert.match(doc, /default-src 'none'/)
  assert.match(doc, /font-src 'none'/)
  assert.match(doc, /color-scheme:dark/)
  assert.match(doc, /name="color-scheme" content="dark"/)
  assert.match(api.mermaidDocument('<svg/>', false), /color-scheme:light/)
  assert.equal(api.mermaidDimensions(doc).aspectRatio, '600 / 300')
  assert.equal(api.mermaidDimensions('<svg viewBox="0 0 0 0"/>').aspectRatio, '2 / 1')
  assert.deepEqual(api.mermaidDimensions('<svg viewBox="0 0 220 900"/>'), {
    width: 220,
    height: 900,
    aspectRatio: '220 / 900',
  })
  for (const br of ['<br>', '<br/>', '<br />', '<BR>']) {
    assert.equal(api.sanitizeMermaid(`A[First${br}Second]`), `A[First${br}Second]`)
  }
  for (const tag of ['<br onclick=alert(1)>', '<img/src=x>', '<video>', '<foreignObject>']) {
    assert.ok(api.sanitizeMermaid(tag).startsWith('&lt;'))
  }
  assert.equal(api.sanitizeMermaid('A <--> B'), 'A <--> B')
})

const tick = () => new Promise((resolve) => setImmediate(resolve))
test('API error classifiers cover status, attachment IDs, retry policy, quotas and parse failures', () => {
  const statuses = [
    [401, 'unauthorized'],
    [402, 'insufficientBalance'],
    [413, 'tooLarge'],
    [429, 'rateLimited'],
    [500, 'serverBusy'],
    [503, 'serverBusy'],
    [418, 'other'],
    [undefined, 'other'],
  ]
  for (const [status, expected] of statuses) assert.equal(api.classifyStatus(status), expected)
  assert.equal(api.classifyApiError(new api.ApiError('network', 'offline')), 'network')
  assert.equal(api.classifyApiError(new api.ApiError('protocol', 'malformed')), 'other')
  assert.equal(api.classifyApiError(new Error('unknown')), 'other')
  for (const [error, retryable] of [
    [new api.ApiError('network', 'offline'), true],
    [new api.ApiError('protocol', 'bad'), false],
    [new api.ApiError('http', 'auth', 401), false],
    [new api.ApiError('http', 'rate', 429), true],
    [new api.ApiError('http', 'busy', 503), true],
    [new Error('unknown'), true],
  ]) {
    assert.equal(api.isRetryableApiError(error), retryable)
  }
  const fileErrors = [
    ['file_ids do not exist or are not created under your account', 'fileIdMissing'],
    ['file data not found for file_id', 'fileDataMissing'],
    ['message.source.file_id: invalid file_id', 'invalidFileId'],
  ]
  for (const [message, code] of fileErrors) {
    assert.equal(api.getFileErrorCode(new api.ApiError('http', message, 400)), code)
    assert.equal(api.getFileErrorCode(new api.ApiError('http', message, 500)), null)
  }
  assert.equal(api.getFileErrorCode(new Error('file data not found for file_id')), null)
  assert.deepEqual(api.extractFileIds('file-api-one file-api-two file-api-one'), [
    'file-api-one',
    'file-api-two',
  ])
  assert.deepEqual(
    api.getUploadErrorInfo(
      new api.ApiError('http', 'User file count limit exceeded across all sub keys: limit 200', 400)
    ),
    { code: 'fileCountLimit', limit: '200' }
  )
  assert.deepEqual(
    api.getUploadErrorInfo(
      new api.ApiError('http', 'User storage quota exceeded: limit 2.5 GB', 400)
    ),
    { code: 'storageLimit', limit: '2.5' }
  )
  for (const message of [
    'You have uploaded an unsupported file',
    'You have uploaded an invalid image',
    'The image is too large to process',
    'password-protected document',
    'Failed to recognize the file',
  ]) {
    assert.deepEqual(api.getUploadErrorInfo(new api.ApiError('http', message, 400)), {
      code: 'parseFailed',
    })
    assert.equal(api.getUploadErrorInfo(new api.ApiError('http', message, 500)), null)
  }
  assert.equal(api.getUploadErrorInfo(new api.ApiError('http', 'other failure', 400)), null)
  assert.equal(api.getUploadErrorInfo(new Error('unrecognized')), null)
})

test('TTS cancels and releases its HTTP body when audio scheduling throws', async () => {
  let cancelled = false
  const body = new ReadableStream({
    start(c) {
      c.enqueue(Uint8Array.of(0, 32))
    },
    cancel() {
      cancelled = true
    },
  })
  globalThis.AudioContext = class {
    state = 'running'
    async close() {}
    createBuffer() {
      throw new Error('schedule failed')
    }
  }
  globalThis.fetch = async () => new Response(body)
  const errors = []
  api.toggleReadAloud('bad-schedule', 'fixture', (error) => errors.push(error))
  await tick()
  assert.equal(cancelled, true)
  assert.equal(body.locked, false)
  assert.equal(api.useReadAloud.getState().status, 'idle')
  assert.match(errors[0].message, /schedule failed/)
})

test('native cold-start hydration preserves cached balance while explicit key changes clear it', async () => {
  const cached = { data: { is_available: true }, fetchedAt: Date.now() }
  localStorage.setItem('chat-demo:balance', JSON.stringify(cached))
  assert.equal(api.useSettings.getState().apiKey, null)
  await api.hydrateApiKey()
  api.ensureBalance()
  assert.deepEqual(api.useBalance.getState().data, cached.data)
  assert.ok(localStorage.getItem('chat-demo:balance'))
  api.setApiKey('fixture-other-account')
  assert.equal(localStorage.getItem('chat-demo:balance'), null)
  assert.equal(api.useBalance.getState().data, null)
})

test('TTS resumes suspended audio, joins odd PCM bytes and finishes when playback precedes EOF', async () => {
  let streamController
  const sources = []
  let closed = 0,
    resumed = 0
  let context
  globalThis.AudioContext = class {
    state = 'suspended'
    currentTime = 0
    destination = {}
    constructor() {
      context = this
    }
    async resume() {
      resumed++
      this.state = 'running'
    }
    async close() {
      closed++
    }
    createBuffer(_, length, rate) {
      return {
        duration: length / rate,
        copyToChannel(samples) {
          sources.push([...samples])
        },
      }
    }
    createBufferSource() {
      return { connect() {}, start() {} }
    }
  }
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(c) {
          streamController = c
        },
      })
    )
  const errors = []
  api.toggleReadAloud('tts', 'fixture', (error) => errors.push(error))
  await tick()
  streamController.enqueue(Uint8Array.of(0))
  streamController.enqueue(Uint8Array.of(64))
  await tick()
  assert.deepEqual(sources, [[0.5]])
  assert.equal(api.useReadAloud.getState().status, 'playing')
  context.currentTime = 10
  streamController.close()
  await tick()
  assert.equal(api.useReadAloud.getState().status, 'idle')
  assert.equal(closed, 1)
  assert.equal(resumed, 1)
  assert.deepEqual(errors, [])
})

test('switching TTS messages cancels a late old stream without changing the new playback', async () => {
  let resolveOld,
    oldCancelled = false
  globalThis.fetch = async (_url, options) => {
    if (JSON.parse(options.body).text === 'old')
      return new Promise((resolve) => {
        resolveOld = resolve
      })
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(Uint8Array.of(0, 32))
        },
      })
    )
  }
  const errors = []
  api.toggleReadAloud('old', 'old', (error) => errors.push(error))
  await tick()
  api.toggleReadAloud('new', 'new', (error) => errors.push(error))
  await tick()
  assert.equal(api.useReadAloud.getState().messageId, 'new')
  resolveOld(
    new Response(
      new ReadableStream({
        cancel() {
          oldCancelled = true
        },
      })
    )
  )
  await tick()
  assert.equal(oldCancelled, true)
  assert.deepEqual(api.useReadAloud.getState(), { messageId: 'new', status: 'playing' })
  assert.deepEqual(errors, [])
  api.stopReadAloud()
})

test('speech responses and read-aloud error mapping preserve protocol and HTTP distinctions', async () => {
  const expected = new Map([
    [400, 'ttsUnavailable'],
    [401, 'apiKeyInvalidRetry'],
    [402, 'insufficientBalance'],
    [429, 'rateLimited'],
    [500, 'ttsFailed'],
  ])
  for (const [status, key] of expected) {
    assert.deepEqual(api.describeReadAloudError(new api.ApiError('http', 'fixture', status)), {
      key,
    })
  }
  assert.equal(
    api.describeReadAloudError(new api.ApiError('protocol', 'bad response')),
    'bad response'
  )
  globalThis.fetch = async () => Response.json({ text: 'recognized' })
  assert.equal(await api.transcribe('fixture', new Blob(['wav'])), 'recognized')
  globalThis.fetch = async () => Response.json({ text: null })
  await assert.rejects(
    api.transcribe('fixture', new Blob(['wav'])),
    (error) => error.kind === 'protocol'
  )
  globalThis.fetch = async () => {
    throw new TypeError('offline')
  }
  await assert.rejects(
    api.transcribe('fixture', new Blob(['wav'])),
    (error) => error.kind === 'network'
  )
})

test('recording encodes clipped mono 16-bit PCM WAV and releases capture resources', async () => {
  let processor,
    stopped = 0,
    disconnected = 0,
    closed = 0
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [
            {
              stop() {
                stopped++
              },
            },
          ],
        }),
      },
    },
  })
  const node = () => ({
    connect() {},
    disconnect() {
      disconnected++
    },
  })
  globalThis.AudioContext = class {
    state = 'running'
    destination = {}
    createMediaStreamSource() {
      return node()
    }
    createScriptProcessor() {
      processor = node()
      return processor
    }
    createAnalyser() {
      return node()
    }
    async close() {
      closed++
    }
  }
  const recording = await api.startRecording(() => assert.fail('Unexpected limit'))
  const samples = new Float32Array(4096)
  samples.set([-2, -1, 0, 1, 2])
  processor.onaudioprocess({ inputBuffer: { getChannelData: () => samples } })
  const blob = await recording.stop()
  const bytes = await blob.arrayBuffer(),
    view = new DataView(bytes)
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'RIFF')
  assert.equal(new TextDecoder().decode(bytes.slice(8, 12)), 'WAVE')
  assert.equal(view.getUint32(24, true), 16000)
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint16(34, true), 16)
  assert.equal(view.getUint32(40, true), 8192)
  assert.deepEqual(
    Array.from({ length: 5 }, (_, n) => view.getInt16(44 + n * 2, true)),
    [-32768, -32768, 0, 32767, 32767]
  )
  recording.cancel()
  assert.equal(stopped, 1)
  assert.equal(disconnected, 3)
  assert.equal(closed, 1)
})

test('Chinese and English messages have identical keys and interpolation placeholders', () => {
  assert.deepEqual(Object.keys(api.en).sort(), Object.keys(api.zh).sort())
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
  for (const key of Object.keys(api.zh))
    assert.deepEqual(placeholders(api.en[key]), placeholders(api.zh[key]), key)
})
