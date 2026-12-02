/**
 * tools/im-image.mjs —— 私信发「图库图片」（走抖音自己的文件上传弹窗，发的是图片消息 aweType=2702）
 *
 * 用法：node tools/im-image.mjs --to-id <sec_uid> --file <图片绝对路径> [--to 昵称] [--dry]
 *
 * 实测链路（recon-image v3, 2026-11-30, 自聊天验证通过）：
 *   Page.setInterceptFileChooserDialog{enabled:true}
 *   → 页面内对 [class*="MsgInputFileUpload"] .semi-upload-add 派发 mousedown/mouseup/click 三件套
 *   → Page.fileChooserOpened 事件拿到 backendNodeId
 *   → DOM.setFileInputFiles({files:[绝对路径], backendNodeId})
 *   → 弹出 [class*="MsgInputSendFileModal"]（按钮：取消 .btnCancle / 发送（N) .btnSure)
 *   → 对 btnSure 三件套点击 ⇒ 上传链 upload/config/v2 → ApplyUploadInner → tos upload → CommitUploadInner
 *     → privacy/batch_build_image → imapi /v1/message/send，弹窗自关
 *   → 回读：我侧（from==='me'）awe===2702 的消息数 +1
 *
 * 注意：直接对隐藏 input 做 DOM.setFileInputFiles 不生效（files 仍为 0），必须走 chooser 拦截路径。
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
import { existsSync, realpathSync } from 'node:fs'

import { openPage, sleep } from '../lib/chrome.mjs'
import { waitList, openConversation, readMessages, hasEditor } from './im-send.mjs'

const argv = process.argv.slice(2)
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? (argv[i + 1] ?? '') : d }
const TO = argOf('--to', '')
const TOID = argOf('--to-id', '')
const FILE = argOf('--file', '')
const DRY = argv.includes('--dry')

const out = (o) => { console.log(JSON.stringify(o, null, 1)); process.exitCode = o.ok ? 0 : 1 }

const dispatch3 = `(function(el){ if(!el) return 'no-el'; el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,view:window})); el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window})); el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return 'ok' })`

async function main() {
  if (!TO && !TOID) return out({ ok: false, error: '缺少 --to 或 --to-id' })
  const file = resolve(FILE || '')
  if (!FILE || !existsSync(file)) return out({ ok: false, error: `图片文件不存在: ${FILE || '(空)'}` })

  const c = await openPage({ url: 'https://www.douyin.com/chat', isolated: true })
  try {
    if (!String(await c.ev('location.href')).includes('/chat')) {
      await c.send('Page.navigate', { url: 'https://www.douyin.com/chat' })
      await sleep(5000)
    }
    await sleep(2500)
    await waitList(c.ev)

    const opened = await openConversation(c.ev, c.send, TO, TOID)
    if (!opened.matched) return out({ ok: false, step: 'open', ...opened })
    const toSecUid = opened.matched.sec_uid || TOID
    if (TOID && toSecUid !== TOID) {
      return out({ ok: false, step: 'verify', error: '打开的会话对端 id 不匹配，已中止', want: TOID, got: toSecUid })
    }
    if (!(await hasEditor(c.ev))) return out({ ok: false, step: 'editor', error: '当前会话没有可用输入框' })

    // 我侧图片消息计数（awe===2702 = 图片）
    const countMineImages = async () =>
      (await readMessages(c.ev)).filter((m) => m.from === 'me' && m.awe === 2702).length
    const imagesBefore = await countMineImages()

    // ① 拦截原生文件选择框
    await c.send('Page.setInterceptFileChooserDialog', { enabled: true })
    let chooser = null
    c.on('Page.fileChooserOpened', (p) => { chooser = p })

    // ② 点上传按钮（三件套，单次 click 不触发）
    const addClicked = await c.ev(`(function(){ var b=document.querySelector('[class*="MsgInputFileUpload"] .semi-upload-add'); if(!b) return 'no-add-btn'; ${dispatch3}(b); return 'clicked' })()`)
    for (let i = 0; i < 12 && !chooser; i++) await sleep(500)
    if (!chooser || !chooser.backendNodeId) {
      return out({ ok: false, step: 'chooser', error: '文件选择框没有打开', addClicked })
    }

    // ③ 通过 chooser 的 backendNodeId 塞入文件（直接给隐藏 input 塞文件无效）
    await c.send('DOM.setFileInputFiles', { files: [file], backendNodeId: chooser.backendNodeId })

    // ④ 等发送文件弹窗
    let modalOpen = false
    for (let i = 0; i < 12; i++) {
      await sleep(700)
      modalOpen = await c.ev(`!!document.querySelector('[class*="MsgInputSendFileModal"]')`)
      if (modalOpen) break
    }
    if (!modalOpen) return out({ ok: false, step: 'modal', error: '发送文件弹窗没有出现' })
    const modalInfo = await c.ev(`(function(){
      var m=document.querySelector('[class*="MsgInputSendFileModal"]');
      var btns=[].slice.call(m.querySelectorAll('button')).map(function(b){ var r=b.getBoundingClientRect(); return { text:(b.innerText||'').trim(), x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), cls:String(b.className) } });
      return { title:(m.innerText||'').replace(/\\s+/g,' ').trim().slice(0,120), buttons:btns }
    })()`)

    if (DRY) {
      // 点「取消」关掉弹窗，不真发
      await c.ev(`(function(){ var b=document.querySelector('[class*="MsgInputSendFileModalbtnCancle"]')||[].slice.call(document.querySelectorAll('[class*="MsgInputSendFileModal"] button')).find(function(x){return /取消/.test(x.innerText||'')}); ${dispatch3}(b); return 'cancelled' })()`)
      await sleep(800)
      return out({
        ok: true, dry: true, sent: false,
        to: opened.matched.nick, to_sec_uid: toSecUid, matched_by: opened.matched_by,
        file, modal: modalInfo, imagesBefore,
      })
    }

    // ⑤ 点「发送（N)」
    const clickRes = await c.ev(`(function(){
      var b=document.querySelector('[class*="MsgInputSendFileModalbtnSure"]')||[].slice.call(document.querySelectorAll('[class*="MsgInputSendFileModal"] button')).find(function(x){return /发送/.test(x.innerText||'')});
      if(!b) return 'no-send-btn'; ${dispatch3}(b); return 'clicked '+(b.innerText||'').trim()
    })()`)

    // ⑥ 轮询回读：弹窗关闭 + 我侧图片消息 +1
    let readback = false, imagesAfter = imagesBefore, modalClosed = false
    for (let i = 0; i < 20; i++) {
      await sleep(1500)
      modalClosed = await c.ev(`!document.querySelector('[class*="MsgInputSendFileModal"]')`)
      imagesAfter = await countMineImages()
      if (modalClosed && imagesAfter > imagesBefore) { readback = true; break }
    }
    const sent = readback
    return out({
      ok: sent, sent, dry: false,
      to: opened.matched.nick, to_sec_uid: toSecUid, matched_by: opened.matched_by,
      file, click: clickRes,
      readback: { imagesBefore, imagesAfter, modalClosed },
    })
  } finally {
    try { await c.send('Page.setInterceptFileChooserDialog', { enabled: false }) } catch {}
    await c.close()
  }
}

const invokedDirectly = (() => {
  try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href } catch { return false }
})()
if (invokedDirectly) main().catch((e) => out({ ok: false, error: String((e && e.message) || e) }))
