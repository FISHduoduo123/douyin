#!/usr/bin/env node
/**
 * plugin-patches/check.mjs —— 插件升级后检查/重新装入本地补丁
 *
 * 用法：
 *   node plugin-patches/check.mjs           只检查，逐个对比 sha256，输出 ✓已装入 / ✗不一致
 *   node plugin-patches/check.mjs --apply   把缺失或不一致的补丁文件复制进插件目录
 *
 * 家目录（persona.md / config.json 的 stickerReply / uid-map.json）不在此脚本覆盖范围，
 * 升级不丢；如需核对 persona 是否还是小肥鱼版，见 README。
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN = 'C:/Users/FISHduoduo/.dsh/profiles/desktop/node_modules/dsh-douyin-scroll'
const HERE = dirname(fileURLToPath(import.meta.url))
const APPLY = process.argv.includes('--apply')

const PATCHES = [
  { rel: 'index.js', note: 'BROWSER_SCRIPTS+im-sticker/im-image / sendSticker+sendImage 接线 / schema 加 stickerReply+memeRequired+memeSource+memeEvery / chat-watch uid-map+浏览器回退 + wakeText 表情包节奏（发图改 douyin_send_image 工具，不 bash）+ restartDutySession + POST /chat/watch/restart + 拉起前 unarchiveSession 摘除归档（防 blocked）+ HTTP 快路径 status8/cookie 失败自动退浏览器读 /chat/fix 浏览器兜底 + 群转达回话走私聊发言人（勿发群：网页端发群手机收不到）+ schema 加 replyComments/replyPerRun（评论区自动回评：值班轮先 douyin_at_me 再 douyin_comment_reply mode:api，每轮最多 replyPerRun 条）+ 自动评论解耦 mentionName（mentionName 空时发普通评论、有则 @mentionName 开头） + 消息工具 text/reason 别名兜底（argText：content/message/replyText/body 等也能当正文）' },
  { rel: 'client.js', note: '面板加「重新启动值班会话」按钮（jpost /chat/watch/restart，点掉 blocked 的值班小鱼会话让下条私信全新拉起）' },
  { rel: join('lib', 'dm-reply.mjs'), note: 'MENTION_RULES(@丽丽) + sticker 动作解码与发送 + pickMemeFile 图库选图 + meme 必做项 prompt + memeEvery 计数节奏（每 N 条回复配一张）' },
  { rel: join('tools', 'im-send.mjs'), note: 'helper export + 直接运行保护（im-sticker/im-image 复用）' },
  { rel: join('tools', 'im-sticker.mjs'), note: '表情包发送器（新文件）' },
  { rel: join('tools', 'im-image.mjs'), note: '图库图片发送器（新文件，文件选择器拦截+发送弹窗三件套，回读 awe=2702 图片消息）' },
  { rel: join('tools', 'im-http.py'), note: '--peer-uid 跳过被风控的 profile/other 反查' },
  { rel: join('tools', 'notice-read-ui.mjs'), note: '通知阅读（新文件，浏览器官方签名读 /aweme/v1/web/notice/，给 py status8 兜底，按 nid 去重）' },
  { rel: join('tools', 'mcp-server.mjs'), note: 'douyin_at_me/douyin_notices 在 py notice-read status8 时兜底到浏览器通道' },
  { rel: join('tools', 'comment-api.mjs'), note: '作品页不可用（验证码等）时改用首页官方签名(frontierSign)直发 comment/publish，不再依赖作品页' },
  { rel: join('tools', 'comment-mention-ui.mjs'), note: '@ 弹层行改 mousedown/mouseup/click 三件套 + mention token 校验（插不进就中止不发纯文本 @）' },
  { rel: join('tools', 'card-share.mjs'), note: '分享按钮改页面内三件套点击 + 回读开目标会话核对 awe=800 且 item===aweme_id，sent 不再硬编码 true' },
  { rel: join('tools', 'mcp-server.mjs'), note: '加 douyin_send_image MCP 工具（source=pack 图库图片 / sticker 抖音自带表情，宿主侧发、无需 shell；值班小鱼发图走它不自己开终端）' },
  { rel: join('prompts', 'duty.md'), note: '值班章程加「私信回话表情包节奏」（每 3 条回复带 1 张，先图后文；发图改用 douyin_send_image 工具，不 bash 跑 im-image/im-sticker）' },
]

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16)

let bad = 0
for (const p of PATCHES) {
  const src = join(HERE, 'files', p.rel)
  const dst = join(PLUGIN, p.rel)
  if (!existsSync(src)) { console.log(`? ${p.rel}  补丁文件缺失（本目录不完整）`); bad++; continue }
  if (!existsSync(dst)) {
    console.log(`✗ ${p.rel}  插件里不存在该文件 ${APPLY ? '' : '（--apply 会新建）'}`)
    bad++
    if (APPLY) { mkdirSync(dirname(dst), { recursive: true }); copyFileSync(src, dst); console.log(`  -> 已装入 ${dst}`) }
    continue
  }
  const same = sha(src) === sha(dst)
  console.log(`${same ? '✓' : '✗'} ${p.rel}  ${same ? '已装入' : '与补丁不一致（插件可能已升级）'}  ${p.note}`)
  if (!same) {
    bad++
    if (APPLY) { copyFileSync(src, dst); console.log(`  -> 已覆盖装入 ${dst}`) }
  }
}

console.log('')
console.log(bad === 0
  ? '全部补丁都已装入 ✅（家目录 persona.md / config.json 的 stickerReply 请另行确认，见 README）'
  : `有 ${bad} 个补丁缺失或不一致 ${APPLY ? '——已按 --apply 装入，请重载插件后再跑 douyin_status' : '——跑 node plugin-patches/check.mjs --apply 重新装入，然后重载插件'}`)
process.exitCode = bad === 0 ? 0 : 2
