# dsh-douyin-scroll 本地补丁包

对本机安装的抖音插件 `dsh-douyin-scroll@0.7.10` 做**功能新增 + bug 修复**的本地叠加层。插件**升级 / 重装**后会丢，用本目录检查并按下面的顺序重新装入。

- 插件安装位置：`C:\Users\FISHduoduo\.dsh\profiles\desktop\node_modules\dsh-douyin-scroll\`
- 插件家目录（DOUYIN_HOME）：`C:\Users\FISHduoduo\.dsh\douyin-duty\`
- 工具统一走 `node/venv` 子进程调用，改 `tools/*.py|mjs` **不需要重载插件**；改 `index.js` / `client.js` / `lib/*` 需要重载插件。

---

## 一、目录结构

```
plugin-patches/
├── README.md                 ← 本说明
├── check.mjs                 ← 检查/装入脚本（node plugin-patches/check.mjs [--apply]）
├── files/                    ← 会覆盖插件源码的补丁（按插件内相对路径存放，与 --apply 复制路径一致）
│   ├── index.js               插件主逻辑
│   ├── client.js              面板 UI
│   ├── lib/dm-reply.mjs       私信回复服务/人设加载
│   ├── prompts/duty.md        值班章程（装完要 cp 到家目录 duty.md）
│   └── tools/
│       ├── im-send.mjs        会话打开/读取/发送（给 im-sticker/im-image 复用）
│       ├── im-sticker.mjs     抖音自带表情发送器（新增）
│       ├── im-image.mjs       dsh-meme 图库图片发送器（新增）
│       ├── im-http.py         HTTP 快路径读取
│       ├── comment-mention-ui.mjs  评论区真 @
│       ├── comment-api.mjs         作品页打不开时改用首页官方签名(frontierSign)直发评论/回复
│       ├── card-share.mjs     分享卡片
│       └── mcp-server.mjs     标准 MCP server（加 douyin_send_image 工具：发给好友表情包图片/抖音自带表情，宿主侧发无需 shell）
└── home/                     ← 家目录（DOUYIN_HOME）文件（一般不会被升级覆盖）
    ├── persona.md             小肥鱼人设（live-read，升级不丢，此处留档/核对）
    └── config-additions.json  需手动并入 config.json 的键
```

---

## 二、补丁清单（按「修复」与「新增」分类）

| 类型 | 文件 | 做了什么 |
| --- | --- | --- |
| 🐛 修复 | `files/index.js` | ① `uid-map.json` 缓存 + 1v1 浏览器回退（`profile/other` 被风控时用 `im-send.mjs --read` 兜底）；② 分享卡片回读/发理由优先 `--to-id`，避免按昵称开错同名会话误判 `verified`；③ `dutySessionUnarchive()`——拉起/重启值班会话前先 `workspaceRegistry.unarchiveSession('douyin-duty-fish-v2')`（归档名单残留该 id 会导致每轮 `turn/end blocked`、模型一次都不请求）；④ **HTTP 快路径 `status_code 8` / cookie／登录类失败自动退浏览器读**（新账号 IM 快路径不认会话时不再干等重试）；⑤ 「检查并修复聊天」`/chat/fix` 同样加浏览器兜底，不再误报「需要重新扫码」；⑥ **群转达回话走私聊发言人**（网页端发群手机端收不到，2026-12-02 实测定论——提示值班用 `douyin_dm --to "<发言人昵称>"` 私聊回，绝不 `--to 群名` 发群） |
| 🐛 修复 | `files/lib/dm-reply.mjs` | ① `MENTION_RULES`：对方消息以「我是丽丽」开头 ⇒ 回复正文加 `@丽丽 `；② 空正文不加 @；③ sticker-only 时正文可为空（不发空文字） |
| 🐛 修复 | `files/tools/notice-read-ui.mjs
files/tools/comment-mention-ui.mjs` | 评论区真 @：弹层行单次 CDP click 改成页面内 `mousedown/mouseup/click` 三件套，并校验编辑器出现 `douyin_mention_word` 实体——插不进就中止，不再发布无真 @ 的纯文本 `@昵称` |
| 🐛 修复 | `files/tools/card-share.mjs` | 分享卡片「sent 误报」：分享按钮改页面内三件套点击；回读不再硬编码 `sent:true`——切到 /chat 打开**目标会话**，在「我发的」里找到 `awe=800` 且 `item===aweme_id` 的卡片才报 sent（修复「只收到理由、没收到卡片」） |
| 🐛 修复 | `files/tools/im-http.py` | 新增 `--peer-uid` 参数：提供时跳过 `profile/other` 反查（该接口对本账号/IP 已被风控、返回空正文），直接按会话 `peer_uid` 匹配 |
| ✨ 新增 | `files/index.js` | `BROWSER_SCRIPTS` 加入 `im-sticker.mjs`/`im-image.mjs`；schema+DEFAULTS+ENUMS 加 `stickerReply`(默认true)、`memeRequired`(默认false)、`memeSource`(`douyin`/`pack`) 、`memeEvery`(默认3)；`manualDmReply` 加 `sendSticker`/`sendImage`（按配置开关挂载），generate 闭包传 `meme`（含 every），noteSent 透传 kind；面板重启按钮路由 |
| ✨ 新增 | `files/client.js` | 面板「聊天设置与状态」加「重新启动值班会话」按钮（jpost `/chat/watch/restart`），值班小鱼卡住时重建/解归档 |
| ✨ 新增 | `files/lib/dm-reply.mjs` | ① 模型可返回 `{"action":"sticker","query","text"}`，先发表情再发文字；② `pickMemeFile` 扫 `<pluginDir>/../dsh-meme/memes/*/memes/<tag>/*` 与 `~/.dsh/meme-packs/*/memes/<tag>/*`，按 query/正文 token 匹配 tag+文件名、未命中随机；③ `meme.required` 时 system 加「必须带表情包」一行，锁内顺序 图片 → sticker → 文字，noteSent kind 为 meme/meme+text |
| ✨ 新增 | `files/prompts/duty.md` | 值班章程加「私信回话表情包节奏」（每 3 条回复带 1 张图：先 `douyin_im_read` 看最近 3 条我发的有没有图，没有就先图后文；**发图改用 `douyin_send_image` 工具，不再 bash 跑 im-image/im-sticker**）。**装完要 `cp prompts/duty.md "$DOUYIN_HOME/duty.md"`** |
| ✨ 新增 | `files/tools/mcp-server.mjs` | 加 `douyin_send_image` 工具（`source=pack` 图库图片按 query 挑或随机 / `source=sticker` 抖音自带表情；宿主侧 `runNode` 发，**值班小鱼不用开 bash/终端**）。⚠️ 价值：值班小鱼会话在 workspace-write 沙箱下 `terminal_open` 起不来（Windows fail-closed 无 shell），只能文字兜底；这个工具让发图不再依赖 shell |
| ✨ 新增 | `files/tools/im-send.mjs` | 复用函数改 `export`（bodyText/readMessages/hasEditor/listConversations/waitList/openConversation），文件尾加「直接运行才执行 main」保护，供 im-sticker/im-image import |
| ✨ 新增 | `files/tools/im-sticker.mjs` | 抖音自带表情发送器：点表情面板 → `--query` 匹配表情名 desc（顺序：收藏 tab1 → 系统表情名 tab0 → 其余 tab，**收藏优先**）→ 三件套发送 → 我侧表情气泡数回读；可选 `--text`；`--dry` 只选不发，输出 `picked` 供核对 |
| ✨ 新增 | `files/tools/im-image.mjs` | dsh-meme 图库图片发送器（图片消息 aweType=2702）：`Page.setInterceptFileChooserDialog` 拦截文件选择框 → 点 `.semi-upload-add` 三件套触发 `Page.fileChooserOpened` → `DOM.setFileInputFiles{backendNodeId}` → 发送弹窗点「发送（N）」三件套 → 回读 awe=2702 数 +1。**注意**：直接给隐藏 input 塞文件无效，必须走 chooser 拦截 |
| —— | `home/persona.md` | 小肥鱼人设（首行身份牌 `<!-- persona: douyin-scroll -->` 不可删；人设加载上限 6000 字） |
| —— | `home/config-additions.json` | 需手动并入 `config.json` 的键：`{"stickerReply": true, "memeRequired": true, "memeSource": "pack", "memeEvery": 3}`（这些键现已进 schema，douyin_config 也能改；`uid-map.json` 插件自动维护，无需手动） |

---

## 三、插件升级后按序重打补丁（checklist）

> 适用场景：抖音插件发布新版本、重装、或 `node_modules` 被清掉。**顺序很重要**，漏了中间某步会表现奇怪。

1. **查新版本 & 确认当前版**：`douyin_update`（只读，不自动升级）。升完确认 `version`。
2. **检查补丁是否已丢**：`node plugin-patches/check.mjs` —— 逐个列出 files/ 里的补丁在插件里是否一致（sha256 对比）。
3. **装入缺失/不一致的补丁**：`node plugin-patches/check.mjs --apply`，把 `files/` 下所有文件复制（覆盖）进插件目录。
4. **同步家目录**（升级不覆盖家目录文件，但核对一遍最稳）：
   ```bash
   cp plugin-patches/home/persona.md    "C:/Users/FISHduoduo/.dsh/douyin-duty/persona.md"
   cp plugin-patches/files/prompts/duty.md "C:/Users/FISHduoduo/.dsh/douyin-duty/duty.md"
   # config.json 确认仍有：stickerReply/memeRequired/memeSource/memeEvery（缺就照 home/config-additions.json 补）
   ```
5. **重载插件**：DSH 插件管理里把 `include:douyin-scroll` 关一下再开（`plugin_manager set_plugin`）。
6. **语法+健康确认**：
   ```bash
   node --check index.js && node --check lib/dm-reply.mjs && node --check tools/im-send.mjs && node --check tools/im-sticker.mjs && node --check tools/im-image.mjs
   douyin_status     # loggedIn / canRun / environmentReady 全 true，account 正确
   ```
7. **功能抽验（自聊天安全靶 Redstone-FISH）**：见下节「验证命令」。

> 新版本若改了这些文件的内部逻辑，`check.mjs --apply` 会用本地补丁**覆盖**新版里的对应文件——若想让新版的新逻辑生效，需先人工比对合并，再放进 `files/`。

---

## 四、验证命令

```bash
# 语法
cd "C:/Users/FISHduoduo/.dsh/profiles/desktop/node_modules/dsh-douyin-scroll"
node --check index.js && node --check lib/dm-reply.mjs && node --check tools/im-send.mjs && node --check tools/im-sticker.mjs && node --check tools/im-image.mjs

# 补丁一致性
cd "D:/Codes/日常/聊天"
node plugin-patches/check.mjs           # 只检查
node plugin-patches/check.mjs --apply   # 装入

# 单测（dm-reply 解码/装配 + meme 节奏）
node --test test-meme-reply.mjs

# E2E（自聊天安全靶 Redstone-FISH；末尾 `--dry` 只选不发）
cd "C:/Users/FISHduoduo/.dsh/profiles/desktop/node_modules/dsh-douyin-scroll"
DOUYIN_HOME="C:/Users/FISHduoduo/.dsh/douyin-duty" node tools/im-sticker.mjs --to-id "MS4wLjABAAAA5492ugHDMkT_03n0IPstv4QHsCld-3PKvG-rb25bsn0" --query "开心" --dry
DOUYIN_HOME="C:/Users/FISHduoduo/.dsh/douyin-duty" node tools/im-image.mjs --to-id "MS4wLjABAAAA5492ugHDMkT_03n0IPstv4QHsCld-3PKvG-rb25bsn0" --file "C:/Users/FISHduoduo/.dsh/profiles/desktop/node_modules/dsh-meme/memes/dafeiyu-001/memes/happy/deyi.jpg" --dry
```
## 五、真实 Edge 守护（9337）

> 抖音网页版视频页/分享面板会对"全新/打过标的浏览器指纹"弹滑动验证码。解法是让插件复用**你真实 Edge 的默认资料档**（可信指纹），并常驻一个调试端口给插件用。

- 脚本：`edge/edge-watchdog.ps1`（已注册为计划任务 **DouyinEdgeWatchdog**，登录时自启、崩溃后自动重拉，每 20 秒探活一次 `http://127.0.0.1:9337/json/version`）。
- 手动安装（换机/重装后）：

```powershell
# 1) 把脚本放到 C:\\Users\\<你>\.dsh\douyin-duty\edge-watchdog.ps1
# 2) 注册计划任务（登录自启）
$ps = 'C:\Users\<你>\.dsh\douyin-duty\edge-watchdog.ps1'
$arg = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $ps + '"'
Register-ScheduledTask -TaskName DouyinEdgeWatchdog -Force `
  -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg) `
  -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME) `
  -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1))
Start-ScheduledTask -TaskName DouyinEdgeWatchdog
```

- 注意：这台 Edge 是用户真实浏览器，**不要关**；关掉后守护会在 20 秒内重拉，但如果用户自己另开的 Edge 占着同一资料档，守护会等到它关闭才成功。
- 插件侧只需 `runtime.json` 里 `cdpPort:9337`（本仓库不含该文件，它在 `~/.dsh/douyin-duty/runtime.json`）。
