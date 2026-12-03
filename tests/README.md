# 功能测试

这里只保留需要持续维护的功能和数据安全测试。测试按模块组织；不保存复审轮次、提交版本对应的临时复现、诊断日志或构建产物。

在仓库根目录运行：

```sh
pnpm test
# 单独运行一个模块：
node --test tests/requests.test.mjs
# C2 真实 React/DOM 键盘与焦点回归（需已安装 Chrome / Edge / Chromium）：
pnpm test:c2
# C3 历史检索与分支定位：
pnpm test:c3
```

| 文件                              | 必要覆盖                                                                                                                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat.test.mjs`                   | 用量提交与失败恢复、账户隔离、共享附件、备份草稿/原件/设置、未知模型导入与缓存                                                                                                                           |
| `storage.test.mjs`                | 并发重命名、中途加载、删除/替换历史后的旧异步回调                                                                                                                                                        |
| `models.test.mjs`                 | 模型图片能力限制、持久化模型与思考强度的输入校验                                                                                                                                                         |
| `requests.test.mjs`               | 图片缩放及上传表单、文档 20/21 聚合守卫、缺失附件选择、再次解析授权/取消、purpose 与新旧备份、原图保留、回复链接过滤                                                                                     |
| `attachment-policy.test.mjs`      | 上传前计费确认取消、选择文字解析、导入期间守卫、重新解析/缺失附件按钮的实际请求路径                                                                                                                      |
| `upload-lifecycle.test.mjs`       | 排队停止、共享任务使用权、迟到成功结果与部分成功保存、旧解析提示快照、缓存/任务复用及失败后重新授权                                                                                                      |
| `attachment-view.test.mjs`        | MIME/SVG 处理、URL 生命周期、文件交付、图片查看器与浮层行为                                                                                                                                              |
| `native-files.test.mjs`           | 分享文件身份、分块字节、写入/清理失败恢复、启动清理与并发分享                                                                                                                                            |
| `settings.test.mjs`               | 设置分组的界面点击与程序导航                                                                                                                                                                             |
| `platform.test.mjs`               | Android 返回层级与外链/引用点击                                                                                                                                                                          |
| `perf.test.mjs`                   | C0 夹具计数与分支、确定性数据、空库注入与事务失败、长任务和帧间隔统计口径                                                                                                                                |
| `rich-gate.test.mjs`              | C1 富内容门控：屏外不执行高亮/语言包/图表/公式排版、进入或聚焦后增强并保留、流式立即渲染且结束后不回退、Mermaid 队列最新优先与取消/失败隔离                                                              |
| `accessibility-browser.test.mjs`  | C2 独立浏览器：主 CSS HTTP 200/规则/实际样式守卫、逐例页面隔离；弹窗与菜单键盘/指针、会话与设置、引用、状态/快速失败/历史分支、图片长名横屏 200%、抽屉遮罩、来源面板、320px/大字体和 coarse pointer 44px |
| `history-search.test.mjs`         | C3 标题/正文范围、跨块命中、取消、限量、完整祖先路径与环/孤儿防护、未保存缓存、生成守卫、导入/新操作后的旧异步结果                                                                                       |
| `history-search-browser.test.mjs` | C3 真实组件/IndexedDB/CSS：标题不读正文，深层富内容就绪/滚动/焦点，移动返回与重开、改词/取消/语言/生成/删除/导入/读失败重试、千会话规模、320px/200% 中英文实际打开结果                                   |
| `safety.test.mjs`                 | 外链/Markdown/Mermaid 边界、ZIP 膨胀防线与 STORE 容量、SSE/usage/上传协议、API 错误分类、余额水合、PCM/TTS/WAV、翻译一致性                                                                               |
| `staging-db.test.mjs`             | 实际暂存附件 MIME 回填：缺少原件或后续引用为空时保留已有非空类型                                                                                                                                         |
| `scripts.test.mjs`                | CDP 等待超时/断连/连接关闭、旧滚动探针慢尾帧 FPS 与零间隔保护                                                                                                                                            |
| `test_docs_scripts.py`            | Python 抓取逐跳重定向、响应上限/fail-fast、非法 Content-Length 回退、标题与验证器路径守卫                                                                                                                |

`helpers/entries/` 只负责导出被测生产模块；`helpers/runtime/` 提供存储、浏览器和平台边界替身。`helpers/compile.mjs` 共用项目现有 Rspack，将测试编译到系统临时目录中的独立子目录，在测试结束后自动清理，不向项目 `tmp/` 写入。测试不安装依赖、不读取用户凭据、不调用真实 API。

当前常规 Node 回归共 **161 项**，`pnpm test:c2` 另有 **35 项**、`pnpm test:c3` 另有 **22 项**真实浏览器回归，Python 专项 **6 项**。存储测试可控制事务提交顺序及失败；图片测试只模拟解码/canvas 边界；平台测试检查参数和字节。C0 工具测试校验夹具、统计口径、备份重编号后的分支语义及尾部就绪探针（含 v4 末轮就绪只等可见富内容、屏外门控块不计入），设备测量另见 C0 记录；C1 富内容门控测试编译真实门控/调度器/组件，仅替换 react、prismjs、mermaid 包与高亮/公式服务替身。这些覆盖不代表真机、真实 React 调度、Android 接收应用或真实 API 验证。

新增测试文件时需更新 `package.json` 的 `test` 命令。保留明确的文件列表，保证 Windows 与 CI 使用相同的测试入口。

`test:c2` 使用单独的临时浏览器配置、离线合成会话和真实 React/DOM；不加载日常浏览器配置，并阻止外部 HTTPS 请求。通过 `C2_BROWSER` 可指定浏览器可执行文件；未找到浏览器会明确失败，不静默跳过。该套件在项目 `tmp/c2-browser-build-*` 与 `tmp/c2-browser-profile-*` 中生成独立产物，结束后检查路径并清理。200% 用例将已计算字号/行高放大两倍，Android 系统字体效果仍由模拟器/设备另测。C2/C3 独立于默认 `pnpm test`，已在 Quality CI 中顺序执行，使用 runner 预装 Chrome；CI 环境自动加入 `--no-sandbox` / `--disable-dev-shm-usage`，本机可用 `BROWSER_NO_SANDBOX=1` 显式启用，启动/CDP 失败附带最多 64 KiB 的 Chrome stderr。TalkBack 人工阅读、触控和系统浮层仍需设备验收。

C2 review 修复后，主 CSS 输出/引用名固定为同一个名称，检查真实 HTTP 成功、规则非空和应用布局样式；说明文字使用稳定标记且匹配数不足时失败。每例重新加载页面并恢复视口/触控/动画模拟，避免失败浮层污染下一例；指针事件前用 elementFromPoint 确认目标未被覆盖。可设置 C2_ARTIFACTS=tmp/某个独立目录 保存诊断截图和观察数据（只允许工作区 tmp 下）。首次 12/12 的 CSS 404 结果已在阶段 C 记录中撤回其带样式布局证明。

`test:c3` 使用与 C2 同样的真实样式守卫、独立临时配置与逐例重载。可通过 `C3_BROWSER` 指定浏览器、`C3_ARTIFACTS=tmp/某目录` 保存截图/观察。规模项使用固定 C0 的 1,000 个列表会话（2,000 条消息，826,000 字节正文），保存首次批次与完成耗时、真实详情读取数及缓存大小；这不是千个长会话或 Android 性能证明。数据替换、保存与检索使用真实 IndexedDB；仅读取失败用例在 `IDBObjectStore.get` 边界注入瞬时异常。320px/200% 用例同时检查中英文、横向范围、滚动后真实指针命中及打开结果，不能仅靠元素属性存在判通过。

C2 引用用例会等待真实 `Page.windowOpen` 事件（最多 2 秒），因为平台适配模块按需加载；仍断言仅打开一次正确链接。

C3 review 修复后，Node 回归补充冷搜索的中断恢复（只读、不入缓存）、恢复修订号只失效一次、旧目标不能消费新目标。浏览器在真实本地异步分块延迟 1 秒时验证改词/切换范围/取消/关闭不会迟到滚动或抢焦点；检查移动重开取消、抽屉自动关闭后正常定位、目标消费后的断点切换，以及 pending/streaming 遗留回答的冷查询、直接打开/普通恢复和实际生成逐 token 不重启进度。最后一项同时观察搜索阶段属性变化，不能仅以缓存命中时没有 IndexedDB 读取代替“未重扫”。

C3-R01 读库取消残留新增 5 项浏览器回归：用原生 IndexedDB 请求，暂缓 success 通知，等待首批结果出现后点击并挂起详情读取；逐项执行改词、范围、取消、关闭，再手动释放读取，验证会话、焦点、滚动及取消状态均不变。另覆盖扫描先完成而打开请求仍待返回时，取消入口仍可用。新例与原先富内容等待阶段的四项测试分别保留。

附件与导入的新增回归：requests 验证明确省略后的超限提示使用最终请求计数、没有 HTTP 调用且保留原附件元数据；C2 浏览器使用真实 ChatInput、图片解码与离线 Files 响应，对照有/无 MIME 的 PNG 在非视觉模型下均不进入草稿或上传，视觉模型正常接纳并通过键盘打开草稿内嵌查看器。另通过真实导出 ZIP、文件输入与 SettingsDialog 验证 v3/v4 导入确认的取消初始焦点、Tab、Enter/Escape 关闭、返回原上传按钮和会话未变；没有以简化 Modal 代替实际导入流程。

## 2026-12-03 补充回归

`safety.test.mjs` 覆盖外链与 Markdown、ZIP 声明/实际解压预算、SSE 与 usage 校验、上传响应、余额水合、PCM/TTS 竞态、WAV 编码、语音错误映射和中英文占位符一致性。`staging-db.test.mjs` 在存储引擎边界替换 IndexedDB，执行真实 MIME 回填；`scripts.test.mjs` 覆盖 CDP 事件的超时/断连释放。`chat.test.mjs` 补充跨会话附件冲突、格式隔离、损坏设置/CRC、NFC 路径消歧及两万条消息树导出；`storage.test.mjs` 覆盖导入期间停止流的写盘守卫。

Python 脚本专项：`python -B -m unittest tests/test_docs_scripts.py`。Android：在 `android/` 运行 `./gradlew testDebugUnitTest --console=plain`；SecureStorage 单测使用真实 JCA AES-GCM，仅替换 Android preferences/Base64 和 Keystore 边界，不代表设备 Keystore 验收。C2 补充 Toast Portal、输入法、API Key 校验卸载、手势、真实 Mermaid 沙箱/网络隔离、嵌套搜索 Tab 与 320px/44px 触控目标。

返工回归补充 GBK/裸百分号外链、编码后的 Capacitor 前缀和未指定地址；Mermaid 主题色系、纯换行标签及窄长图尺寸；真实草稿图片/文件的粗指针删除区命中与焦点环、模态框和 Toast 的双向完整 Tab 循环、HTTPS 提示和点击后的 Copied 提示、查看器边界及 resize。ZIP 用例拒绝 1,024 × 1 MiB 零数据条目与小条目累计膨胀；大 STORE 测试用稀疏 File 替身验证超过 1 GiB 的目录不会被业务总额拒绝，没有声称实际搬运 1.1 GiB 附件。另有真实小包 STORE 往返、超过 1 MiB 的草稿设置往返、共享 MIME、导出原件消失、TTS 异常取消和 API 错误分支覆盖。
