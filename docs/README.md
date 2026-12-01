# rLive 文档

这里按使用、开发和平台排查整理文档。项目介绍与下载入口见[项目首页](../README.md)。

**快速入口：** [用户指南](zh/用户指南.md) · [开发指南](zh/开发指南.md) · [架构说明](zh/架构说明.md) · [发布流程](zh/发布流程.md)

## 更新公告

| 版本 | 内容 |
| ---- | ---- |
| [v9.8.0](zh/更新公告/v9.8.0.md) | 斗鱼账号自动签到与等级展示、直播网页全屏修复、关注卡片房间号文案简化 |
| [v9.7.0](zh/更新公告/v9.7.0.md) | YouTube 直播与实时聊天、关注主播开播通知、AcFun 点播弹幕与分 P 续播，以及 B 站竖屏播放改进 |
| [v9.6.0](zh/更新公告/v9.6.0.md) | AcFun 直播弹幕和视频、文章评论，播放侧栏关注菜单，Android 点播首开与播放、封面加载优化；Windows 核心功能与各平台构建已验收 |
| [v9.5.3](zh/更新公告/v9.5.3.md) | AcFun 首期接入、xASR 中英字幕与体验改进，并修复 Android 的 `sha2` 依赖、AGP 资源收缩与签名证书输出解析 |
| [v9.5.2（未发布，Android artifact 上传前失败）](zh/更新公告/v9.5.2.md) | APK 构建、R8、签名和原生符号检查通过，但 CI 解析 `V2 Signer:` 证书指纹时误报；修复与完整说明见 v9.5.3 公告 |
| [v9.5.1（未发布，Android 构建失败）](zh/更新公告/v9.5.1.md) | AGP `9.3.1` 优化资源收缩要求 `android.nonFinalResIds=true`，R8 阶段失败；修复与完整说明见 v9.5.3 公告 |
| [v9.5.0（未发布，Android 构建失败）](zh/更新公告/v9.5.0.md) | Android Release 构建因共用 B 站授权缓存使用 `sha2`、但该依赖仅限桌面目标而失败；最终修复与完整说明见 v9.5.3 公告 |
| [v9.4.0](zh/更新公告/v9.4.0.md) | 抖音弹幕发送与服务器确认回显、抖音精确搜索、移动端图标导航、播放返回与 VOD 首片加载修复 |
| [v9.3.2](zh/更新公告/v9.3.2.md) | B 站下载离线与媒体统一、MP4 合并修复、FFmpeg 精简与 Windows 运行库闭合、原子计数 API 更新；Android 真机 / macOS 验收仍有限 |
| [v9.3.1（未发布，构建失败）](zh/更新公告/v9.3.1.md) | Windows 时间函数引入未随包提供的 DLL，被发布检查拦截；修复与升级说明见 v9.3.2 公告 |
| [v9.3.0（未发布，草稿已撤回）](zh/更新公告/v9.3.0.md) | 原始公告归档，未公开；功能说明与后续修复见 v9.3.2 公告 |

## 我要使用 rLive

| 文档 | 内容 |
| ---- | ---- |
| [用户指南](zh/用户指南.md) | 安装、界面、直播与视频观看、AcFun 文章阅读与评论、弹幕、关注与历史、设置及常见问题 |
| [录制与回放](zh/录制与回放.md) | 桌面录制、自动录制、分割、关注页录制库、本地回放、弹幕列表定位与 ASS 弹幕导出 |
| [视频下载](zh/视频下载.md) | 桌面与 Android 的 B 站 VOD 下载、关注页下载队列与断点续传、MP4 合并、字幕缓存、应用内离线播放与续播 |
| [IPTV 与投屏](zh/IPTV与投屏.md) | 公开频道源、自定义 M3U、可用性检测、DLNA 投屏 |
| [本地语音字幕](zh/本地语音字幕.md) | Qwen3-ASR / xASR 模型选择、下载、识别设置、说话人区分、翻译与 CPU / CUDA 要求 |
| [短视频功能](zh/短视频功能.md) | B 站竖屏推荐流、交互操作、登录条件及能力边界；抖音短视频下线说明 |

## 我要开发或构建

| 文档 | 内容 |
| ---- | ---- |
| [开发指南](zh/开发指南.md) | nightly 工具链、编译缓存、启动与检查命令、应用图标生成、Windows/WSL 构建、FFmpeg 与 Android 调试 |
| [架构说明](zh/架构说明.md) | 前后端分层、五条核心数据路径、会话边界、存储与模块地图 |
| [B 站视频功能设计](zh/B站视频功能设计.md) | 视频页、UGC / PGC 播放、来源队列与选集、连播、DASH 合成、VOD 弹幕、视频下载与 UP 主关注 |
| [播放器技术文档](zh/播放器技术文档.md) | 播放分层、结构化播放源、代理生命周期、多画面、故障转移与代理遥测 |
| [UI 与动画技术文档](zh/UI与动画技术文档.md) | 组件与主题令牌、响应式布局、Web Animations / CSS 动效规范与验证清单 |
| [Android 开发与构建](zh/Android开发与构建.md) | Windows/WSL 下的 JDK/SDK/NDK、APK 构建、真机与模拟器调试 |
| [发布流程](zh/发布流程.md) | 版本递增、签名配置、产物清单与发布前核验 |
| [代码审计与优化方向](zh/代码审计与优化方向.md) | 性能/功能优化的代码证据、优先级、实施边界与验收指标（不等于已实施） |
| [性能优化](zh/性能优化.md) | 播放与图片链路性能问题、根因与实机测试前后对比（VOD/短视频首屏、分片卡死、刷新、封面加载） |
| [弹幕性能实测](zh/弹幕性能实测.md) | 直播与 VOD 弹幕链路的优化前后对照、瓶颈定位与侧栏钉底回归修复 |
| [VOD 加载与续播性能实测](zh/VOD加载与续播性能实测.md) | 从头加载与深位置续播的历史实机时间线、前后端瓶颈、网络边界及重新验证口径 |

## 我要接入或排查某个平台

| 文档 | 内容 |
| ---- | ---- |
| [哔哩哔哩](zh/哔哩哔哩平台API文档.md) | 接口、签名、弹幕协议与发送边界 |
| [B 站 VOD 推荐实时性调查](zh/B站VOD推荐实时性调查.md) | APP 推荐缓存与发布日期调查、20 分钟首页刷新修复及 Windows 验收 |
| [斗鱼](zh/斗鱼平台API文档.md) | betard / h5room、纯 Rust 签名链、弹幕收发与结果语义 |
| [虎牙](zh/虎牙平台API文档.md) | 移动端页解析、anticode、FLV 与发送条件 |
| [抖音](zh/抖音平台API文档.md) | 直播 feed 与分区列表、`a_bogus` 验签、本地签名实时弹幕；短视频推荐下线依据 |
| [Twitch](zh/Twitch平台API文档.md) | 公开 GraphQL、语言分片分页、HLS 与匿名 IRC |
| [YouTube](zh/YouTube平台API文档.md) | 匿名直播搜索、频道直播入口、HLS 清晰度与网页聊天 |
| [AcFun](zh/AcFun平台API文档.md) | 直播、视频与文章接入，直播与视频弹幕、评论、观看历史与续播、公开接口与播放边界 |

## 性能原始数据

`bench/` 存放各篇性能文档引用的原始采集结果，命名规则为 `主题-日期.json`（如
`danmu-migration-desktop-2026-10-15.json`）。文件是采集时的原始记录，不随代码演进重写；
文档里的结论、口径与失效说明以对应正文为准。

| 文件 | 来源 |
| ---- | ---- |
| [image-loading-2026-11-18.json](bench/image-loading-2026-11-18.json) | Windows 主窗口封面分流、视频缩略图、慢请求与返回列表缓存采样（[性能优化](zh/性能优化.md)） |
| [rust-target-2026-11-04.json](bench/rust-target-2026-11-04.json) | Rust stable / nightly 干净构建体积、构建耗时、测试结果、最终目标目录与历史缓存清理（[开发指南](zh/开发指南.md)） |
| [rust-target-windows-2026-11-04.json](bench/rust-target-windows-2026-11-04.json) | Windows MSVC 下 Rust stable / nightly 干净构建的逻辑与实际分配体积、EXE / PDB、构建耗时和库测试（[开发指南](zh/开发指南.md)） |
| [danmu-migration-desktop-2026-10-15.json](bench/danmu-migration-desktop-2026-10-15.json) · [danmu-migration-android-2026-10-15.json](bench/danmu-migration-android-2026-10-15.json) | 弹幕引擎迁移到 `danmu` 的桌面与真机对照（[弹幕性能实测](zh/弹幕性能实测.md)） |
| [danmaku-android-device-2026-10-15.json](bench/danmaku-android-device-2026-10-15.json) | Android 真机 7 组运行（同上，上一轮） |
| [danmaku-panel-pinned-fix-2026-10-13.json](bench/danmaku-panel-pinned-fix-2026-10-13.json) · [danmaku-android-rerun-2026-10-13.json](bench/danmaku-android-rerun-2026-10-13.json) | 钉底跟随修复的同包对照与模拟器重测 |
| [danmaku-p0-2026-10-12.json](bench/danmaku-p0-2026-10-12.json) · [danmaku-p1-2026-10-13.json](bench/danmaku-p1-2026-10-13.json) · [danmaku-p2-2026-10-13.json](bench/danmaku-p2-2026-10-13.json) | 弹幕优化 P0 / P1 / P2 归档 |
| [danmaku-android-120hz-2026-10-12.json](bench/danmaku-android-120hz-2026-10-12.json) · [vod-danmaku-android-2026-10-12.json](bench/vod-danmaku-android-2026-10-12.json) | 120Hz 显示节奏与 VOD 弹幕对照 |
| [vod-optimization-2026-09-24.json](bench/vod-optimization-2026-09-24.json) | VOD 首屏与续播阶段数据（[VOD 加载与续播性能实测](zh/VOD加载与续播性能实测.md)） |
| [vod-home-investigation-2026-11-07.json](bench/vod-home-investigation-2026-11-07.json) | VOD 推荐首页成功/失败样本、512 KiB 正文截断及 `auto/off` 代理交错对照（[VOD 加载与续播性能实测](zh/VOD加载与续播性能实测.md)） |
| [vod-home-fix-2026-11-07.json](bench/vod-home-fix-2026-11-07.json) | VOD 续传验证器拒绝证据、完整分片回退与自动恢复修复验收（同上） |
| [vod-recommend-freshness-2026-11-15.json](bench/vod-recommend-freshness-2026-11-15.json) | APP 推荐返回不更新、真实发布时间与刷新参数对照（[调查报告](zh/B站VOD推荐实时性调查.md)） |
| [vod-recommend-freshness-fix-2026-11-15.json](bench/vod-recommend-freshness-fix-2026-11-15.json) | 推荐缓存过期与首页刷新、失效通知、补货状态及失败重试验收（同上） |
| [loading-fix-2026-11-17.json](bench/loading-fix-2026-11-17.json) | Windows 实机首页深分页、视频推荐、直播与固定 VOD 的加载/响应耗时、查询所有权、离页清理和修复行为验收（[性能优化](zh/性能优化.md#问题五本轮慢加载调查与实机验证)、[VOD 加载与续播性能实测](zh/VOD加载与续播性能实测.md#第六轮2026-11-17-加载响应与修复行为复测)） |

架构图有两套，用途不同：`assets/architecture.svg` 是项目首页展示用的分层总览；
运行架构的详细图由本机工具生成在 `diagrams/`，该目录不入库。
