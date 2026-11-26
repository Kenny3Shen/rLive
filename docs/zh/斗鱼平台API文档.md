# 斗鱼平台 API 文档

面向要修改斗鱼适配器的开发者，说明浏览、播放签名、账号签到与实时弹幕的接入方式。
当前状态：浏览、播放、弹幕接收、扫码/Cookie 登录、客户端每日自动签到、普通弹幕发送与会话级自动发送均已接入；弹幕发送已在测试直播间完成端到端验证。

## 能力总览

| 能力 | 状态 | rLive 行为 |
| --- | --- | --- |
| 分类、推荐、分区房间、搜索 | 已支持 | 使用网页/H5 读取接口；推荐、分区与搜索按上游分页结果展示。搜索同时覆盖在播房间与未开播主播。 |
| 房间详情 | 已支持 | 解析房间、主播、热度、公告、开播状态与开播时间。 |
| 播放与清晰度 | 已支持 | 使用 `getEncryption` 加密描述符 + 本地 MD5 链签名的 `getH5PlayV1` 获取线路和清晰度。保存了账号 Cookie 时原画（`rate = 0`）可正常取到；未保存时上游会把原画请求降级为蓝光4M。 |
| 实时弹幕接收 | 已支持 | 连接斗鱼弹幕网关，过滤高频进场噪声并展示普通消息与礼物事件。 |
| 账号 | 已支持 | 可扫码登录或手动保存完整 Cookie；只保存在当前设备。设置页读取账号摘要时探测登录态，失效会提示并自动退出。 |
| 客户端每日签到 | 可选开启 | 按账号默认关闭。开启后在 rLive 运行期间按北京时间签到，不进入直播间，也不包含鱼吧、粉丝团签到。 |
| 普通弹幕发送与会话级自动发送 | 已验证 | 已在测试直播间完成发送；每个片段仍按平台确认和真实回显处理。 |

## rLive 接入接口

读取能力通过统一适配器接口提供：`get_categories`、`get_recommend_rooms`、`get_category_rooms`、`search_rooms`、`get_room_detail`、`get_play_qualities` 与 `get_play_urls`。

实时能力由 `danmaku_connect`（接收房间事件）和 `douyu_danmaku_send_status` / `douyu_danmaku_send`（当前账号发送一个文本片段）提供；手动发送与会话级自动发送复用后两者。接收链路与发送链路是不同网关职责，两者都遵守应用代理设置。

## 分区寻址

斗鱼的目录接口按层级分开寻址，两级不能混用：

| 目标 | 地址 |
| --- | --- |
| 二级分区（`cate2Id`） | `m.douyu.com/hgapi/live/cate/newRecList?cate2={id}`，被拒时回落 `www.douyu.com/gapi/rkc/directory/mixList/2_{id}/{page}` |
| 一级聚合（`cate1Id`） | `www.douyu.com/gapi/rkc/directory/mixList/1_{cate1Id}/{page}` |

前端为每个父分区合成的「全部X」入口形如 `{ id: "0", parent_id: cate1Id }`，这个哨兵值必须走一级地址：`mixList/2_0` 返回 `rl: []` 与 `pgcnt: 0`，移动端接口也不接受一级聚合（传 `cate1` 或 `cate2=0` 一律回 `error: 1`），因此聚合请求直接用 Web 端 `1_{cate1Id}`、不尝试移动端。二级分区维持原有的移动端优先、Web 回落顺序。

## 搜索

搜索按关键词同时请求两路索引，两路共用同一个 `page`、每页 `pageSize=20`：

| 索引 | 地址 | 覆盖范围 | 关键字段 |
| --- | --- | --- | --- |
| 房间 | `japi/search/api/searchShow?kw=&page=&pageSize=` | 只有正在直播的房间 | `rid`、`roomName`、`nickName`、`roomSrc`、`hot` |
| 主播 | `japi/search/api/searchAnchor?kw=&page=&pageSize=` | 全部主播，含未开播 | `rid`、`nickName`、`avatar`、`isLive`、`isLoop`、`description` |

解析约定：

- 在播判定统一为 `isLive == 1 && isLoop != 1`。`isLoop == 1` 是视频轮播房间（实测 `rid 9804176`），与 `live_status_from_room_info` 里 `show_status == 1 && videoLoop != 1` 的口径一致，因此搜索角标和房间页不会互相矛盾。
- 房间索引的条目先入列（它带真实直播标题），主播索引给出的开播判定优先，因为只有它带 `isLoop`。两路按 `rid` 去重。
- 主播索引的 `description` 是主播签名而不是直播标题（`desType` 0/1 时尤为明显），因此这些条目的 `title` 留空，由前端退回主播名，不把签名当标题展示。
- `hot` 是本地化标签（如 `237.2万`）而非原始数字，走 `parse_online_label` 近似还原；主播索引没有这个字段，未开播条目热度为 0。
- 翻页只要任一索引还有下一页就继续。主播索引比房间索引深得多（实测「旭旭宝宝」909 条命中，前三页 `rid` 互不重复），房间索引先耗尽时不该把滚动停在那里。

搜索接口有独立风控：短时间连续深翻会返回 `{"error": 8, "msg": "您的行为可能存在风险, 请完成验证"}` 且 `data` 为空对象。适配器把 `error != 0` 当成错误而不是「没有结果」，并且只在两路索引都失败时才向上报错——一路被限流时先把另一路的结果给出来。

## 上游数据与播放

播放签名由 `sites/douyu/sign.rs` 以纯 Rust 计算，不依赖 JS 运行时：

1. 从 `wgapi/livenc/liveweb/websec/getEncryption` 拉取短时效加密描述符（进程内缓存并单飞刷新）。
2. `auth` 由描述符的 `key` / `rand_str` / `enc_time` 迭代 MD5 链得到，每次播放请求都用当前时间戳重新计算。
3. 签名只在内存中短暂使用；播放请求发往 `lapi/live/getH5PlayV1`。旧 `getH5Play` 端点已被上游下线（HTTP 403）。

### 长时播放与签名续接

斗鱼返回的 HTTP-FLV 地址带 `expire=300` 等签名参数。约 300 秒后 CDN 会正常关闭旧连接，而不是返回传输错误；`mpegts.js` 因此发出 `loading_complete`。若前端把它当成直播结束并重新取地址、销毁 MSE，画面会短暂变黑且进度归零。

房间主播放与多画面使用的 `PlayUrl.douyu_flv_recovery` 携带 `room_id`、`rate` 与 `cdn`，并通过 `stream_proxy_start` 的 `douyuFlvRecovery` 交给 Rust 代理。代理在旧上游正常结束后用同一组上下文取得新签名地址，继续写入原下游 HTTP-FLV 响应；续接段会去掉重复的 FLV 头、metadata 与音视频 sequence header，保留连续时间轴并过滤重叠帧，因此 Video.js / MSE 无需重建。卡片悬停预览是短时低画质会话，不透传该字段。

续接失败、CDN 不可达或编码配置变化时，代理结束原响应，前端仍按既有恢复路径重新取签名与切换线路，不把失败伪装成连续播放。提前 EOF、网络错误等异常仍直接走原有故障处理。

### 实机验收（2026-10-24）

Windows WebView2（Edg155）实测房间 6979222，实际播放蓝光4M AVC/AAC：连续播放约 1204 秒（20 分钟），期间完成四次 300 秒续期，`upstream_requests = 5`、`failures = 0`。同一 `<video>` 与 blob 未变化；从第 179 秒起每秒采样一次，共 1024 次，全部 `readyState = 4` 且未暂停，`source` 变化、回退、`waiting`、`loadstart`、`emptied`、`adapter_error`、`loading_complete` 均为 0。

该结果仅覆盖上述环境、房间及当时返回的蓝光4M AVC/AAC，不外推其他平台、清晰度或编码。真实网络异常或换编码仍可能走既有恢复路径，不保证任意网络条件下都无卡顿。

### 原画与账号 Cookie

斗鱼按会话放行高码率档位：**未登录时服务端会把原画（`rate = 0`）请求静默降级为蓝光4M（`rate = 4`）**，接口仍返回 `error = 0`，因此调用方不能以响应码判断是否拿到原画，只能看 `rtmp_live` 是否带 `_4000` 后缀。实测同一房间同一时刻：

| 播放请求携带的 Cookie | 返回 | 流 |
| --- | --- | --- |
| 匿名兜底 `dy_did` | `rate = 4` | `..._4000.flv`，1080p30 / 4 Mbps |
| 已登录账号 Cookie | `rate = 0` | `....flv`，1080p60 / 16 Mbps |

因此 `getEncryption` 与 `getH5PlayV1` **必须使用同一份 Cookie**：描述符与下发它的会话绑定，混用匿名描述符与账号会话会被服务器以 HTTP 403 拒绝。适配器把已保存的账号值合并进播放 Cookie（`play_cookie`），并在描述符缓存里同时记录 `did` 与 Cookie，避免跨会话复用。未保存账号时退化为纯匿名，行为与之前一致。

## 账号与弹幕发送

提供完整的当前账号 Cookie 即授权发送，无需额外的本机发送开关；缺失必要 Cookie 时直接拒绝，不随机生成设备 ID，也不把普通 JWT 当作弹幕 JWT。发送只接受数字房间号、非空单行文本和按房间 3 秒本机冷却。

当前发送状态机（socket 可写不等于平台接收，必须走完加密协商）：

```text
loginreq → loginres → getEncryption → livreq → livres → lsigreq → chatmessage → chatres / error
```

实现要点：使用当前网页形态的登录字段、稳定设备身份和弹幕会话 JWT；按服务端下发的加密配置完成 `livreq` / `lsigreq` 协商，并限制不可信响应的迭代次数、长度和字符集；WSS 与 HTTP 发现共享代理策略，支持安全的 HTTP CONNECT 隧道。

会话级自动发送入口在房间标题栏右侧、移动端「更多房间操作」和全屏「更多操作」，默认关闭且不持久化，需当前 Cookie/可发送状态和文本校验都有效才可由用户主动开启，登录本身不会启动自动发送。开启时立即发送首段，把换行和连续空白压缩为一个空格，再按 grapheme 拆成每段最多 20 个用户可见字符且不超过斗鱼 UTF-16 上限的有序片段，末段后从首段循环。请求不重叠，后续发送起始至少相隔当前会话设置的发送间隔。

### 账号等级与登录态探测

`account_get_profile` 通过斗鱼网页页头使用的 `GET https://www.douyu.com/lapi/member/api/getInfo?client_type=0` 读取当前账号资料。等级取自成功响应中的 `msg.exp_info.lev`，不是 `msg.exp` 的总经验，也不是粉丝团等级。无法读取等级时不显示等级。

资料接口无法确认会话时（包括收到匿名响应），使用关注列表首页作为后备探针：`wgapi/livenc/liveweb/follow/list?sort=0&cid1=0&offset=0&limit=1`。两种请求均遵守应用代理设置，保留已保存的设备字段，仅在缺失时补上与搜索一致的兜底 `dy_did` / `acf_did`；资料请求不跟随重定向。

后备探针对「失效」保持保守，因为设置页会据此自动退出登录：

| 应答 | 判定 |
| --- | --- |
| `error = 0` | 平台确认该会话，账号状态为有效。 |
| `error = -1`（`msg` 为「用户未登陆或token已过期」） | 平台明确拒绝，账号状态为已失效。未登录与已过期共用这条应答。 |
| 其它非零 `error`、非 JSON、缺字段、HTTP 失败或网络错误 | 一律留在「未知」，不改动已保存的 Cookie。 |

其它非零取值是业务或风控失败（例如搜索接口的 `error = 8` 需要完成验证），不能当作会话已失效。显示名来自 Cookie 自身的 `acf_username`，因此探针不可用时仍然可用。

### 客户端每日签到

`douyu_checkin_status` 与 `douyu_checkin_set_enabled` 读取和更新当前账号的本地签到设置；`douyu-checkin-updated` 通知设置页重新读取状态。后端调度按北京时间划分日期，成功或平台确认已经签到后，当天不再请求。平台明确拒绝凭据后暂停到重新登录；只有连接未建立或 HTTP 429 才有限重试。请求可能已送达但回执无法确认时，当天不再重发，提示到斗鱼客户端核对。应用退出后不执行，换号不会继承另一个账号的设置或结果。

签到使用 `POST https://apiv2.douyucdn.cn/h5nc/sign/sendSign`，从已保存 Cookie 的 `acf_uid`、`acf_biz`、`acf_stk`、`acf_ct`、`acf_ltkid` 构建客户端 `token`，只随 URL 编码表单发送。请求遵守应用代理设置，不发送完整 Cookie、不跟随重定向。只有状态码一致、奖励列表结构正确的 `data.sign_pl` 才确认为签到成功；成功应答中的 `data: []` 表示今日已签到。回执若包含账号标识，必须与当前账号一致。空对象、错误响应和不符合结构的回执均不记为完成。

表单请求和回执校验参考 [Fy1Sync 的客户端签到](https://github.com/Fy1ng/Fy1Sync/blob/c1704b9ea5058588e677ab38fa29e93e2be94aa1/server/douyu/checkInActions.ts)，已签到的空数组语义参考 [DouyuEx](https://github.com/qianjiachun/douyuEx/blob/master/src/packages/Sign/Sign_Client.js)。成功、已签到和回执异常由本地测试覆盖，尚未使用真实账号验证签到成功。

### 结果语义

每次发送必须区分三个阶段，不能以本地提交当作成功：

| 阶段 | 含义 |
| --- | --- |
| 本地提交 | 应用已把请求交给发送连接，不代表平台接收。 |
| `chatres(res=0)` | 斗鱼网关已确认接收。 |
| 房间真实回显 | 正常收弹幕连接收到该消息，才会显示在 rLive 列表与飘屏中。 |

`error` 或非零 `res` 是明确拒绝；写后超时、关闭或读失败属于「已提交但未确认」，不会自动重试。前端不会根据 command 返回值合成消息；遇到未知结果不要连续重复点击发送，应以直播间真实状态为准。

## 已知限制

- 编辑文本、切换房间、离开页面、关闭应用或任意发送失败都会停用自动发送；失败或未知写入不自动重试。
- 单个 grapheme 无法容纳在平台上限内时显示校验错误。
- 不提供批量发送、自动回复、礼物、支付或自动重试。
- 已验证结果覆盖当前网页流程与测试环境；Cookie、房间条件和上游版本变化仍可能影响结果。
- 斗鱼 Cookie 只保存在本机 SQLite；签名、Cookie、JWT、消息正文和原始回包不写入日志，不导出、不上传。

## 代码位置

- 站点与播放：`src-tauri/src/sites/douyu/mod.rs`
- 播放签名：`src-tauri/src/sites/douyu/sign.rs`
- 账号资料与等级：`src-tauri/src/sites/douyu/profile.rs`（入口为 `sites::douyu::lookup_account_profile`）
- Cookie 处理与会话有效性探针：`src-tauri/src/sites/douyu/session.rs`（入口仍为 `sites::douyu::cookie_session_status`）
- 客户端签到请求与调度：`src-tauri/src/sites/douyu/checkin.rs`、`src-tauri/src/douyu_checkin.rs`
- 弹幕接收与发送状态机：`src-tauri/src/danmu_rs/douyu.rs`
- 扫码登录：`src-tauri/src/account/douyu_qr.rs`
- command、授权与本机冷却：`src-tauri/src/commands/danmaku.rs`
