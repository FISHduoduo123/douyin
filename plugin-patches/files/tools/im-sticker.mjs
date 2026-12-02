#!/usr/bin/env node
/**
 * tools/im-sticker.mjs —— 表情包发送器（抖音自带表情面板，纯 UI 路径）
 * ============================================================================
 * 全程无窗口：复用 im-send.mjs 的 Chrome 会话/开会话/身份闸，只是「发」的动作
 * 从「输入框打字回车」换成「点表情面板里的一张表情」。
 *
 * 用法：
 *   node tools/im-sticker.mjs --to-id <sec_uid> --query "开心" [--text "附言"] [--dry]
 *   node tools/im-sticker.mjs --to "示例好友" --query "开心" --dry
 *
 * 输出：一行 JSON
 *   {ok, sent, to, to_sec_uid, query, picked:{desc}, sticker_before, sticker_after, readback, …}
 *
 * 面板交互结论（recon6-9 实测）：
 *   - 开面板：对 [class*="messageMsgInputiconAction"] 派发合成 click（svg 上没有 el.click）
 *   - 表情项：[class*="emojiEmojiItememojiItem"]，内含 imgBox>img 和 desc（名称）
 *   - tab 栏 [class*="emojiEmojisModalTabsubTab"]，0-3 启用；tab0=最近（带 desc 名）
 *   - 面板里没有搜索框 ⇒ query 用客户端 desc 包含匹配；匹配不到取第一项
 *   - 发送：对目标项 imgBox 依次派发 mousedown/mouseup/click（单发 click 不发送）
 *   - 回读：我侧（头像在列表右半边）的 [class*="MessageItemEmojiemojiBox"] 计数 before/after
 * ============================================================================
 */
import { openPage, sleep } from '../lib/chrome.mjs'
import { bodyText, hasEditor, openConversation } from './im-send.mjs'

const out = (o) => { console.log(JSON.stringify(o, null, 1)); process.exitCode = o.ok ? 0 : 1 }

const argv = process.argv.slice(2)
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? (argv[i + 1] ?? '') : d }
const TO = argOf('--to', '')
const TOID = argOf('--to-id', '')
const QUERY = argOf('--query', '')
const TEXT = argOf('--text', '')
const DRY = argv.includes('--dry')

/** 去掉群名尾巴「(12)」—— 本地重实现，避免再 import 带正则的 baseNick */
const baseNick = (s) => {
  const t = String(s || '').trim()
  const m = t.match(/\((\d+)\)\s*$/)
  return m ? t.slice(0, m.index).trim() : t
}

/**
 * 数「我发的」表情包气泡数。
 * 判据同 im-send.readMessages：36×36 头像落在列表右半边 = 我发的；
 * 只数含 MessageItemEmojiemojiBox 的消息行。DOM 新的在上，倒着扫继承头像归属。
 */
const countMyStickers = async (ev) => {
  const raw = await ev(String.raw`(function(){
    var listNode = document.querySelector('[class*="messageMessageList"]')
      || document.querySelector('[class*="componentsRightPanel"]') || document.body;
    var lb = listNode.getBoundingClientRect();
    var mid = lb.left + lb.width / 2;
    var rows = Array.prototype.slice.call(document.querySelectorAll('[class*="messageMessageBox"]'));
    var mine = 0, carry = '';
    for (var i = rows.length - 1; i >= 0; i--) {
      var n = rows[i];
      var r = n.getBoundingClientRect();
      var im = Array.prototype.slice.call(n.querySelectorAll('img')).filter(function(img){
        var b = img.getBoundingClientRect();
        if (b.width < 28 || b.width > 48) return false;
        if (Math.abs(b.width - b.height) > 6) return false;
        var cy = b.top + b.height / 2;
        return cy >= r.top - 2 && cy <= r.bottom + 2;
      })[0];
      var side = '';
      if (im) {
        var ib = im.getBoundingClientRect();
        side = ((ib.left + ib.width / 2) < mid) ? 'them' : 'me';
      }
      if (side) carry = side;
      if (n.querySelector('[class*="MessageItemEmojiemojiBox"]') && carry === 'me') mine++;
    }
    return String(mine);
  })()`)
  return Number(raw) || 0
}

/** 点开表情面板（svg 元素没有 .click()，必须 dispatchEvent 合成事件） */
const openEmojiPanel = async (ev) => await ev(String.raw`(function(){
  var el = document.querySelector('[class*="messageMsgInputiconAction"]');
  if (!el) return 'no-button';
  var r = el.getBoundingClientRect();
  if (r.width < 5) return 'hidden';
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  return 'clicked';
})()`)

/** 读当前面板里可见的表情项 [{desc, x, y}]（x/y 是 imgBox 中心，供派发事件或点击） */
const readPanelItems = async (ev) => {
  const raw = await ev(String.raw`(function(){
    var panel = document.querySelector('[class*="componentsemojiemojiPanel"]');
    if (!panel) return 'null';
    var items = Array.prototype.slice.call(panel.querySelectorAll('[class*="emojiEmojiItememojiItem"]'));
    var out = [];
    items.forEach(function(it){
      var r = it.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return;
      var d = it.querySelector('[class*="emojiEmojiItememojiItemDesc"], [class*="emojiItemDesc"]');
      var desc = d ? String(d.innerText || '').trim() : '';
      var box = it.querySelector('[class*="emojiEmojiItemimgBox"]') || it;
      var br = box.getBoundingClientRect();
      out.push({ desc: desc, x: Math.round(br.left + br.width / 2), y: Math.round(br.top + br.height / 2) });
    });
    return JSON.stringify(out);
  })()`)
  try { return JSON.parse(String(raw)) || [] } catch { return [] }
}

/** 切到第 i 个 tab（0 起），返回是否成功 */
const clickTab = async (ev, i) => await ev(String.raw`(function(){
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[class*="emojiEmojisModalTabsubTab"]'));
  var enabled = tabs.filter(function(t){ return !t.getAttribute('aria-disabled') && !/disabled/.test(String(t.className||'')); });
  var t = enabled[${i}];
  if (!t) return 'no-tab';
  t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  return 'ok';
})()`)

/** 对面板里第 idx 个表情项的 imgBox 派发 mousedown/mouseup/click —— 实测这样才真正发送 */
const sendPanelItem = async (ev, idx) => await ev(String.raw`(function(){
  var panel = document.querySelector('[class*="componentsemojiemojiPanel"]');
  if (!panel) return 'no-panel';
  var items = Array.prototype.slice.call(panel.querySelectorAll('[class*="emojiEmojiItememojiItem"]'));
  var it = items[${idx}];
  if (!it) return 'no-item';
  var box = it.querySelector('[class*="emojiEmojiItemimgBox"]') || it;
  ['mousedown','mouseup','click'].forEach(function(type){
    box.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, buttons: type === 'mousedown' ? 1 : 0, clientX: 0, clientY: 0 }));
  });
  return 'sent';
})()`)

const closePanel = async (ev) => await ev(String.raw`(function(){
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return 'esc';
})()`)

async function main() {
  if (!TO && !TOID) return out({ ok: false, error: '缺收件人（--to 或 --to-id）' })
  const c = await openPage({ url: 'https://www.douyin.com/chat', isolated: true })
  const chromed = c.status
  try {
    const url = await c.ev('location.href')
    if (!String(url).includes('/chat')) {
      await c.send('Page.navigate', { url: 'https://www.douyin.com/chat' })
      await sleep(5000)
    }
    const opened = await openConversation(c.ev, c.send, TO, TOID)
    if (opened.status === 'ambiguous') return out({ ok: false, error: '多个同名的人，不敢猜', nick: TO, candidates: opened.candidates, hint: opened.hint })
    if (opened.status === 'no-list') return out({ ok: false, error: '会话列表没加载出来（可能还没登录）', chrome: chromed })
    if (opened.status === 'offscreen') return out({ ok: false, error: opened.hint || '会话项不在可视区，已中止', nick: opened.want_nick, sec_uid: opened.want_sec_uid, detail: opened, chrome: chromed })
    if (opened.status === 'unverifiable' || opened.status === 'mismatch') return out({ ok: false, error: opened.hint || '核对会话身份失败，已中止', detail: opened })
    if (opened.status === 'not-found') return out({ ok: false, error: opened.hint || (TOID ? `会话列表里没有 sec_uid=${TOID} 这个人` : `会话列表里没找到「${TO}」`), near_misses: opened.near_misses || [], candidates: opened.candidates || [], chrome: chromed })
    if (!(await hasEditor(c.ev))) return out({ ok: false, error: '会话没打开（找不到输入框）', opened, chrome: chromed })
    const target = opened.matched || { sec_uid: TOID || '', nick: TO }

    // 发送前最后一道身份闸（同 im-send）
    const gateNick = String(await c.ev(String.raw`(function(){
      var r = document.querySelector('[class*="componentsRightPanel"]');
      if (!r) return '';
      var lines = (r.innerText || '').split('\n').map(function(s){ return s.trim(); }).filter(Boolean);
      return lines.length ? lines[0] : '';
    })()`) || '').trim()
    if (gateNick && target.nick && baseNick(gateNick) !== baseNick(target.nick)) {
      return out({ ok: false, sent: false, error: '发送前核对失败：右栏是「' + gateNick + '」，不是「' + target.nick + '」，已中止（没发出去）', want: target.nick, got: gateNick, chrome: chromed })
    }

    const stickerBefore = await countMyStickers(c.ev)

    // 开面板并轮询等表情项出现
    const openRes = await openEmojiPanel(c.ev)
    let items = []
    for (let t = 0; t < 20 && !items.length; t++) {
      await sleep(300)
      items = await readPanelItems(c.ev)
    }
    if (!items.length) {
      return out({ ok: false, sent: false, error: '表情面板没打开或没有表情项（open=' + String(openRes) + '）', to: target.nick, to_sec_uid: target.sec_uid || undefined, sticker_before: stickerBefore, chrome: chromed })
    }

    // 带 query 时按「收藏(tab1) → 系统表情名(tab0=最近/系统包) → 后面的 tab」的顺序
    // 找「desc 包含 query」的项；命中就留在那个 tab 发它。匹配不到 ⇒ 回 tab0 取第一项。
    // 面板本身没有搜索框（recon9 确认），query 匹配全在客户端 desc 上做。
    const q = String(QUERY || '').trim()
    let picked = null
    if (q) {
      for (const i of [1, 0, 2, 3]) {
        if (i !== 0) {
          const r = await clickTab(c.ev, i)
          if (r !== 'ok') continue
          await sleep(500)
        }
        const cur = i === 0 ? items : await readPanelItems(c.ev)
        const hit = cur.find((p) => p.desc && p.desc.includes(q))
        if (hit) { items = cur; picked = hit; break }
        if (i !== 0) { await clickTab(c.ev, 0); await sleep(400) } // 没命中切回 tab0，避免在错误 tab 发送
      }
      if (!picked) {
        await clickTab(c.ev, 0)
        await sleep(400)
        items = await readPanelItems(c.ev)
      }
    }
    if (!picked) picked = items[0]
    if (!picked) return out({ ok: false, sent: false, error: '面板里没有可发的表情项', query: q, chrome: chromed })

    if (DRY) {
      await closePanel(c.ev)
      return out({
        ok: true, sent: false, dry: true,
        to: target.nick, to_sec_uid: target.sec_uid || undefined, matched_by: opened.matched_by || (TOID ? 'sec_uid' : 'nickname'),
        query: q || undefined, picked, panel_items: items.length,
        sticker_before: stickerBefore, chrome: chromed,
      })
    }

    // 找到 picked 在当前面板里的序号再派发事件（坐标可能因 tab 切换变化）
    let idx = items.findIndex((p) => p.desc === picked.desc && p.x === picked.x && p.y === picked.y)
    if (idx < 0) idx = 0
    const sendRes = await sendPanelItem(c.ev, idx)
    await sleep(2600)

    const stickerAfter = await countMyStickers(c.ev)
    const readback = stickerAfter > stickerBefore

    // 可选附言：走输入框+回车（同 im-send）
    let textResult = null
    if (String(TEXT || '').trim()) {
      const text = String(TEXT).trim()
      const pos = JSON.parse(await c.ev(String.raw`(function(){
        var eds = Array.prototype.slice.call(document.querySelectorAll('[contenteditable="true"], textarea'));
        for (var i = 0; i < eds.length; i++) { var e = eds[i]; var r = e.getBoundingClientRect(); if (r.width > 80 && r.height > 10) return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }); }
        return '{}';
      })()`))
      if (pos && pos.x) {
        await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 })
        await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 })
        await sleep(400)
        await c.send('Input.insertText', { text })
        await sleep(800)
        await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
        await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
        await sleep(2200)
        textResult = { len: text.length, sent: true }
      } else {
        textResult = { len: text.length, sent: false, error: '找不到输入框，附言没发' }
      }
    }

    return out({
      ok: readback, sent: readback,
      to: target.nick, to_sec_uid: target.sec_uid || undefined,
      matched_by: opened.matched_by || (TOID ? 'sec_uid' : 'nickname'),
      query: q || undefined, picked, send_panel: String(sendRes),
      sticker_before: stickerBefore, sticker_after: stickerAfter, readback,
      text: textResult || undefined,
      clicked: opened.status, chrome: chromed,
      error: readback ? undefined : '回读没看到我发的表情包数量增加（可能没发出去）',
    })
  } finally { c.close() }
}

main().catch((e) => out({ ok: false, error: String(e?.message ?? e) }))
