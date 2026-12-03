import { BackupError, fail } from './errors.js'
import { isFileId } from './paths.js'
import {
  EXPORT_FORMAT_VERSION,
  FULL_FORMAT_VERSION,
  type ArchiveKind,
  type AppSettingsFile,
  type ChatMessage,
  type FileEntry,
  type Fragment,
  type SearchResult,
  type SessionFile,
  type SessionIndexEntry,
  type TokenUsageEntry,
} from './format.js'

/**
 * 按格式定义校验，返回只含已定义字段的新对象：容器与元数据严格校验，无法解析的内容片段丢弃。
 * 可空字段必须显式为 null；可选字段允许缺省，存在时严格校验。
 */

type Read<T> = (value: unknown) => T

const invalid = () => fail('backupIncomplete')

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : invalid()

const string: Read<string> = (value) => (typeof value === 'string' ? value : invalid())

const boolean: Read<boolean> = (value) => (typeof value === 'boolean' ? value : invalid())

const number: Read<number> = (value) =>
  typeof value === 'number' && Number.isFinite(value) ? value : invalid()

/** 非负安全整数（u32 等） */
const count: Read<number> = (value) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : invalid()

const time: Read<string> = (value) => {
  if (typeof value !== 'string') {
    return invalid()
  }
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/.exec(value)
  if (!match) {
    return invalid()
  }
  // Date 只保留毫秒；校验时补齐/截断精度，返回时保留原文，避免丢失微秒或纳秒。
  const milliseconds = `${match[1]}.${(match[2] ?? '').padEnd(3, '0').slice(0, 3)}Z`
  const parsed = new Date(milliseconds)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === milliseconds
    ? value
    : invalid()
}

const nullable =
  <T>(read: Read<T>): Read<T | null> =>
  (value) =>
    value === null ? null : read(value)

const list =
  <T>(read: Read<T>): Read<T[]> =>
  (value) =>
    Array.isArray(value) ? value.map(read) : invalid()

const oneOf =
  <const T extends string>(...values: T[]): Read<T> =>
  (value) =>
    values.includes(value as T) ? (value as T) : invalid()

const tipStyle = oneOf('INFO', 'WARNING', 'CAUTION')
const searchStatus = oneOf('WIP', 'FINISHED', 'FAILED')
const toolMetadata = (item: Record<string, unknown>) => ({
  ...(Object.hasOwn(item, 'stage_id') ? { stage_id: count(item.stage_id) } : {}),
  ...(Object.hasOwn(item, 'group_id') ? { group_id: count(item.group_id) } : {}),
})

const searchResult: Read<SearchResult> = (value) => {
  const item = record(value)
  return {
    url: string(item.url),
    title: string(item.title),
    snippet: string(item.snippet),
    published_at: nullable(time)(item.published_at),
    site_name: nullable(string)(item.site_name),
    ...(Object.hasOwn(item, 'site_icon') ? { site_icon: nullable(string)(item.site_icon) } : {}),
  }
}

const fileEntry: Read<FileEntry> = (value) => {
  const item = record(value)
  if (typeof item.id !== 'string' || !isFileId(item.id)) {
    fail('backupInvalidFiles')
  }
  return {
    id: string(item.id),
    file_name: string(item.file_name),
    file_size: count(item.file_size),
    token_usage: nullable(count)(item.token_usage),
    inserted_at: time(item.inserted_at),
    export_path: nullable(string)(item.export_path),
    is_image: boolean(item.is_image),
    width: nullable(count)(item.width),
    height: nullable(count)(item.height),
    ...(Object.hasOwn(item, 'mime_type') ? { mime_type: nullable(string)(item.mime_type) } : {}),
    // 未知值保留旧数据的缺省语义，不能用导入内容改变为任意上传用途。
    ...(item.purpose === null ||
    item.purpose === 'user_data' ||
    item.purpose === 'text_recognition' ||
    item.purpose === 'rich_layout_recognition'
      ? { purpose: item.purpose }
      : {}),
  }
}

/** 完整备份（v4）专有的用量明细；存在时严格校验 */
const tokenUsage: Read<TokenUsageEntry> = (value) => {
  const item = record(value)
  return {
    input_tokens: count(item.input_tokens),
    cache_creation_input_tokens: count(item.cache_creation_input_tokens),
    cache_read_input_tokens: count(item.cache_read_input_tokens),
    output_tokens: count(item.output_tokens),
    ...(Object.hasOwn(item, 'server_tool_use')
      ? {
          server_tool_use: (() => {
            const tool = record(item.server_tool_use)
            return {
              web_search_requests: count(tool.web_search_requests),
              tool_search: count(tool.tool_search),
            }
          })(),
        }
      : {}),
  }
}

const readFragment: Read<Fragment> = (value) => {
  const item = record(value)
  const type = string(item.type)
  switch (type) {
    case 'REQUEST':
      return { type, content: string(item.content) }
    case 'RESPONSE':
      return { type, content: string(item.content) }
    case 'TEMPLATE_RESPONSE':
      return { type, content: string(item.content) }
    case 'THINK':
      return {
        type,
        content: string(item.content),
        elapsed_secs: nullable(number)(item.elapsed_secs),
      }
    case 'TIP':
      return { type, content: string(item.content), style: tipStyle(item.style) }
    case 'CONTENT_RISK':
      return { type, content: string(item.content), style: tipStyle(item.style) }
    case 'PARTIAL_FILE_READ': {
      const ratio = number(item.ratio)
      return { type, ratio: ratio >= 0 && ratio <= 100 ? ratio : invalid() }
    }
    case 'TOOL_SEARCH':
      return {
        type,
        queries: list(string)(item.queries),
        results: list(searchResult)(item.results),
        ...(Object.hasOwn(item, 'status') ? { status: searchStatus(item.status) } : {}),
        ...toolMetadata(item),
      }
    case 'TOOL_OPEN':
      return {
        type,
        status: searchStatus(item.status),
        url: nullable(string)(item.url),
        title: nullable(string)(item.title),
        ...(Object.hasOwn(item, 'snippet') ? { snippet: nullable(string)(item.snippet) } : {}),
        ...(Object.hasOwn(item, 'site_name')
          ? { site_name: nullable(string)(item.site_name) }
          : {}),
        published_at: nullable(time)(item.published_at),
        ...toolMetadata(item),
      }
    case 'TOOL_FIND':
      return {
        type,
        status: oneOf('WIP', 'FINISHED', 'NO_RESULT', 'FAILED')(item.status),
        ...(Object.hasOwn(item, 'pattern') ? { pattern: string(item.pattern) } : {}),
        ...toolMetadata(item),
      }
    case 'READ_LINK':
      return {
        type,
        results: list((result) => {
          const entry = record(result)
          return {
            signature: string(entry.signature),
            ...(Object.hasOwn(entry, 'url') ? { url: string(entry.url) } : {}),
            ...(Object.hasOwn(entry, 'title') ? { title: nullable(string)(entry.title) } : {}),
          }
        })(item.results),
      }
    case 'FILE':
      return { type, files: list(fileEntry)(item.files) }
    case 'TOOL_IMAGE_SEARCH':
      return {
        type,
        status: searchStatus(item.status),
        ...(Object.hasOwn(item, 'image_indexes')
          ? { image_indexes: list(count)(item.image_indexes) }
          : {}),
        ...toolMetadata(item),
        results: list((result) => {
          const entry = record(result)
          return {
            title: string(entry.title),
            source_page_url: string(entry.source_page_url),
            snippet: string(entry.snippet),
            site_name: nullable(string)(entry.site_name),
            published_at: nullable(time)(entry.published_at),
          }
        })(item.results),
      }
    default:
      return invalid()
  }
}

/** 单个内容片段不兼容不影响其余消息；容器、元数据和后续消息树校验仍严格执行。 */
const fragment: Read<Fragment | null> = (value) => {
  try {
    return readFragment(value)
  } catch (error) {
    if (error instanceof BackupError && error.key === 'backupIncomplete') {
      return null
    }
    throw error
  }
}

const message: Read<ChatMessage> = (value) => {
  const item = record(value)
  return {
    id: count(item.id),
    parent_id: nullable(count)(item.parent_id),
    role: oneOf('USER', 'ASSISTANT')(item.role),
    status: oneOf(
      'WIP',
      'FINISHED',
      'CONTENT_FILTER',
      'FAILED',
      'INCOMPLETE',
      'CONTEXT_LENGTH_EXCEEDED',
      'TIMEOUT'
    )(item.status),
    thinking_enabled: boolean(item.thinking_enabled),
    search_enabled: boolean(item.search_enabled),
    accumulated_token_usage: count(item.accumulated_token_usage),
    inserted_at: time(item.inserted_at),
    fragments: list(fragment)(item.fragments).filter((item): item is Fragment => item !== null),
    // 完整备份（v4）专有字段；官方 v3 产物没有这些字段
    ...(Object.hasOwn(item, 'model') ? { model: nullable(string)(item.model) } : {}),
    ...(Object.hasOwn(item, 'effort') ? { effort: nullable(string)(item.effort) } : {}),
    ...(Object.hasOwn(item, 'usage') ? { usage: nullable(tokenUsage)(item.usage) } : {}),
  }
}

/** 会话 ID 用于拼接条目名，不能含路径分隔符 */
const sessionId: Read<string> = (value) => {
  const id = string(value)
  return isFileId(id) ? id : invalid()
}

/**
 * 版本号用于校验归档格式兼容性；字段结构由各字段的校验函数保证。
 * v3（无 archive_kind）是官方兼容的历史格式；v4 且 archive_kind='full' 是本应用完整备份。
 * 返回识别出的归档类型，供导入流程分流文案与设置恢复。
 */
export const checkManifest = (value: unknown): ArchiveKind => {
  const item = record(value)
  const version = item.export_format_version
  if (typeof version === 'number' && Number.isInteger(version)) {
    if (version > FULL_FORMAT_VERSION) {
      return fail('backupNewerVersion')
    }
    if (version === FULL_FORMAT_VERSION) {
      // 版本相同但不是本应用的完整备份（如官方将来发布 v4 历史格式），不能套用读取规则
      return item.archive_kind === 'full' ? 'full' : fail('backupInvalidVersion')
    }
    if (version === EXPORT_FORMAT_VERSION) {
      return 'legacy'
    }
  }
  return fail('backupInvalidVersion')
}

/** app_settings.json（仅完整备份）；整体损坏按无设置导入，不阻断会话恢复 */
export const readAppSettings = (value: unknown): AppSettingsFile | null => {
  try {
    const item = record(value)
    if (item.schema !== 1) {
      return null
    }
    const settings = record(item.settings)
    return {
      schema: 1,
      exported_at: time(item.exported_at),
      settings: {
        locale: string(settings.locale),
        theme_preference: string(settings.theme_preference),
        tts_voice: string(settings.tts_voice),
        location: settings.location ?? null,
        thinking: boolean(settings.thinking),
        search: boolean(settings.search),
        sider_collapsed: boolean(settings.sider_collapsed),
        model: string(settings.model),
        thinking_effort: string(settings.thinking_effort),
        ...(typeof settings.doc_parse_mode === 'string'
          ? { doc_parse_mode: settings.doc_parse_mode }
          : {}),
      },
      drafts: Object.fromEntries(
        Object.entries(record(item.drafts)).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      ),
    }
  } catch {
    return null
  }
}

export const readSessionIndex: Read<SessionIndexEntry[]> = list((value) => {
  const item = record(value)
  return {
    id: sessionId(item.id),
    title: nullable(string)(item.title),
    pinned: false,
    message_count: count(item.message_count),
    inserted_at: time(item.inserted_at),
    updated_at: time(item.updated_at),
  }
})

export const readSessionFile: Read<SessionFile> = (value) => {
  const item = record(value)
  return {
    id: sessionId(item.id),
    title: nullable(string)(item.title),
    pinned: false,
    current_message_id: count(item.current_message_id),
    inserted_at: time(item.inserted_at),
    updated_at: time(item.updated_at),
    messages: list(message)(item.messages),
  }
}
