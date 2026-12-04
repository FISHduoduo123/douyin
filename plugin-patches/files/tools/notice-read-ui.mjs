/**
 * tools/notice-read-ui.mjs —— 用真实浏览器（9337）内页官方签名读互动通知
 * ────────────────────────────────────────────────────────────
 * 为什么需要它：notice-read.py 用的是自养 a_bogus 签名器；切号后 /aweme/v1/web/notice/
 * 对新号一律 status_code=8（Cookie 不被信任），于是 douyin_at_me / douyin_notices 全空。
 * 而真实 Edge 内页的 window.byted_acrawler.frontierSign() 生成官方 X-Bogus，签名后
 * fetch 同一接口 status_code=0，能读出评论区 @ / 回复我的评论。
 *
 * 用法（与 notice-read.py 对齐）：
 *   DOUYIN_HOME=… node tools/notice-read-ui.mjs            # 干净 JSON
 *   DOUYIN_HOME=… node tools/notice-read-ui.mjs --raw      # 连原始条目
 *
 * 输出：{ ok, counts, items, warnings }；items 里每条与 notice-read.py 的 norm() 同形状。
 */
import { openPage, sleep } from '../lib/chrome.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const HOME = process.env.DOUYIN_HOME
  || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'douyin-duty') : '')
const RAW = process.argv.includes('--raw')

const TYPE_NAME = {
  31: '回复了评论 / 在我的评论下回复',
  32: '回复了你的评论',
  33: '关注了你',
  34: '点赞了你的作品',
  35: '评论了你的作品',
  41: '点赞了你的评论',
  45: '@了你（评论区）',
  46: '@了你（作品）',
}

// 与 notice-read.py 的 GROUPS / 参数对齐（同时给 group 和 notice_group，缺一 status=5）
const GROUPS = [700, 960, 401, 601]
const COMMON = 'device_platform=webapp&aid=6383&channel=channel_pc_web&pc_client_type=1&version_code=190500&version_name=19.5.0&cookie_enabled=true&screen_width=1920&screen_height=1080&browser_language=zh-CN&browser_platform=Win32&browser_name=Chrome&browser_version=141.0.0.0&engine_name=Blink&engine_version=141.0.0.0&os_name=Windows&os_version=10&platform=PC'

/**
 * 在浏览器内对一条通知归一化（与 notice-read.py norm() 对齐、覆盖核心字段）
 * 仅做必要字段：type/type_name/nid/create_time/nickname/uid/content/aweme_id/comment_id/
 *   root_comment_id/aweme_type/work_url/web_url/video_url/comment_url + raw
 */
const NORM = `(function normUi(it) {
  var rec = { type: it&&it.type, type_name: 'type_'+(it&&it.type), nid: it&&it.nid!=null?String(it.nid):null, create_time: it&&it.create_time };
  if (it) rec.type_name = ${JSON.stringify(TYPE_NAME)}[it.type]||('type_'+it.type);
  var keys = ['at','comment','digg','follow','fans','im','system'];
  for (var i=0;i<keys.length;i++){
    var blk = it && it[keys[i]]; if(!blk||typeof blk!=='object') continue;
    var ui = (blk.user_info||blk.from_user)||{};
    var inner = (blk.comment&&typeof blk.comment==='object')?blk.comment:null;
    if(inner){
      var iu = inner.user||{};
      if(iu.nickname) ui = iu;
      if(inner.cid) rec.comment_id = String(inner.cid);
      if(inner.text) rec.content = String(inner.text).trim();
    }
    rec.nickname = ui.nickname||'';
    rec.uid = ui.uid!=null?String(ui.uid):'';
    rec.content = rec.content || (blk.content||'');
    var sch = blk.schema_url||'';
    var m;
    if (sch && (m=/aweme\\/detail\\/(\\d+)/.exec(sch))) { rec.aweme_id = m[1];
      var cm=/(?:^|[?&])cid=([0-9]+)/.exec(sch); if(cm) rec.comment_id = rec.comment_id||cm[1]; }
    if (blk.aweme_id) rec.aweme_id = rec.aweme_id||String(blk.aweme_id);
    var aw = (blk.aweme&&typeof blk.aweme==='object')?blk.aweme:{};
    if (aw && aw.aweme_id) { rec.aweme_id = rec.aweme_id||String(aw.aweme_id); rec.aweme_desc = String(aw.desc||'').slice(0,80); }
    if (aw && aw.aweme_type!=null) rec.aweme_type = Number(aw.aweme_type);
    // 网页版作品链接
    for (var s=0;s<3 && !rec.work_url;s++){ var u = [blk.work_url,blk.web_url,blk.share_url,blk.schema_url][s]; if(!u) continue; }
    var urlSrc = blk.work_url||blk.web_url||blk.share_url||aw&&(aw.work_url||aw.web_url||aw.share_url)||'';
    // 楼根
    if (blk.parent_id) rec.root_comment_id = String(blk.parent_id);
    var lv1 = (blk.level1_comment&&typeof blk.level1_comment==='object')?blk.level1_comment:null;
    if (lv1){ if(lv1.cid) rec.root_comment_id = rec.root_comment_id||String(lv1.cid); rec.root_author = (lv1.user||{}).nickname||''; rec.root_text = String(lv1.text||'').slice(0,60); }
    var rep = (blk.reply_comment&&typeof blk.reply_comment==='object')?blk.reply_comment:null;
    if (rep){ rec.reply_to_nickname = (rep.user||{}).nickname||''; rec.reply_to_text = String(rep.text||'').slice(0,60); if(rep.cid) rec.reply_to_comment_id = String(rep.cid); }
    if (rec.aweme_id){
      var route = 'video'; if (rec.aweme_type===68||rec.aweme_type===150) route='note';
      rec.work_url = rec.work_url || ('https://www.douyin.com/'+route+'/'+rec.aweme_id);
      rec.web_url = rec.work_url; rec.video_url = rec.work_url;
      if (rec.comment_id) rec.comment_url = rec.work_url+'?comment_id='+rec.comment_id;
    }
    break;
  }
  return rec;
})`

const FETCH_ALL = `(async function(){
  var a=[700,960,401,601]; var COMMON=${JSON.stringify(COMMON)}; var out=[];
  for (var g=0;g<a.length;g++){
    var group=a[g];
    var q='is_new_notice=1&is_mark_read=0&count=20&min_time=0&group='+group+'&notice_group='+group;
    var url='https://www.douyin.com/aweme/v1/web/notice/?'+COMMON+'&'+q;
    var sign=''; try { var o=window.byted_acrawler.frontierSign({url:url}); sign=o?(o['X-Bogus']||o.X_Bogus||''):''; } catch(e){ out.push({group:group,error:String(e)}); continue; }
    var resp=await fetch(url+(sign?'&X-Bogus='+encodeURIComponent(sign):''),{credentials:'include'});
    var j=null; try{ j=await resp.json(); }catch(e){}
    var list=(j&&j.notice_list_v2)||[];
    var items=[]; for(var k=0;k<list.length;k++){ var rec=${NORM}(list[k]); if(RAW_MODE) rec.raw=list[k]; items.push(rec); }
    out.push({group:group, status:resp.status, status_code:j&&j.status_code, count:list.length, items:items,
      error: (j&&j.status_code!==0)? 'group='+group+' status_code='+j.status_code : null});
  }
  return out;
})()`

async function main() {
  const out = { ok: true, counts: {}, items: [] }
  try {
    const c = await openPage({ isolated: true })
    await c.send('Page.navigate', { url: 'https://www.douyin.com/' })
    await sleep(9000)
    // 等签 SDK 就位
    for (let i = 0; i < 20; i++) {
      const ready = await c.ev(`(() => typeof window.byted_acrawler === 'object' && typeof window.byted_acrawler.frontierSign === 'function')()`).catch(() => false)
      if (ready) break
      await sleep(1500)
    }
    const groups = await c.ev(`(() => { globalThis.RAW_MODE=${RAW}; return ${FETCH_ALL} })()`)
    const warnings = []
    const seenItems = new Set()
    for (const g of groups) {
      if (g.status_code !== 0) { warnings.push(g.error || ('group=' + g.group + ' status=' + g.status)) ; continue }
      out.counts[String(g.group)] = g.count
      for (const it of g.items) {
        // ⭐ 同一 @ 会跨多个 group（700/960/601）各返回一次；按 通知id 去重，避免重复
        const key = it.nid || (it.aweme_id + ':' + (it.comment_id || '') + ':' + it.create_time)
        if (seenItems.has(key)) continue
        seenItems.add(key)
        out.items.push(it)
      }
    }
    if (groups.length && warnings.length === groups.length && !out.items.length) {
      out.ok = false
      out.error = '全部通知组读不到（status_code≠0）—— 浏览器通道也失败：' + warnings.join('；')
    }
    out.warnings = warnings
    if (RAW) out.raw_groups = groups
    await c.close()
  } catch (e) {
    out.ok = false
    out.error = String(e && e.message || e)
    out.warnings = out.warnings || ['浏览器读通知异常']
  }
  try { if (HOME) writeFileSync(join(HOME, 'notice-ui.json'), JSON.stringify(out, null, 1), 'utf-8') } catch { /* 归档失败不影响输出 */ }
  console.log(JSON.stringify(out))
}

main().catch((e) => { console.log(JSON.stringify({ ok: false, error: String(e && e.message || e) })); process.exitCode = 1 })