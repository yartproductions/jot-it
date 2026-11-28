#!/usr/bin/env python3
"""The page talks to the iPhone app: asks permission, hands iOS the reminder list, applies Done tapped on a notification."""
import sys, threading, functools, http.server, os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parent.parent
def nav(pg, s):
    """Open a screen the way you would: from home, things other than the feed live in MENU."""
    sel = f'[data-act="open"][data-arg="{s}"]'
    if not pg.locator(sel).count() and pg.locator('[data-act="open"][data-arg="menu"]').count():
        pg.click('[data-act="open"][data-arg="menu"]'); pg.wait_for_timeout(80)
    pg.locator(sel).first.click()

ok = []
def check(n, c, d=''):
    ok.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n + (f'  [{d}]' if d and not c else ''))
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT)); H.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
FAKE = """window.__calls=[];window.__actions=[];window.webkit={messageHandlers:{
  jotitNotify:{postMessage:m=>{__calls.push(m);if(m.op==='drain'){const a=__actions;window.__actions=[];return Promise.resolve({actions:a})}return Promise.resolve({ok:true,granted:true})}},
  jotitHaptics:{postMessage:k=>__calls.push({op:'haptic',k})},
  jotitCanvas:{postMessage:m=>{__calls.push({op:'canvas-'+m.op});const H=36e5;
    if(m.op==='status')return Promise.resolve({connected:!!window.__cvOn});
    if(m.op==='connect'){window.__cvOn=true;return Promise.resolve({connected:true})}
    if(m.op==='fetch')return Promise.resolve({items:[{id:'a1',course:'ENG 102',title:'Essay 2',type:'assignment',due:Date.now()+30*H,submitted:false,missing:false,url:'https://school.instructure.com/x'},
      {id:'a2',course:'ART 110',title:'Sketchbook',type:'assignment',due:Date.now()+5*H,submitted:true,missing:false,url:''}],error:''});
    return Promise.resolve({ok:true})}}}};"""
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}); ctx.route('https://fonts.*/**', lambda r: r.abort())
    ctx.add_init_script(FAKE)
    ctx.add_init_script("if(!localStorage.getItem('jotit.v1'))localStorage.setItem('jotit.v1',JSON.stringify({seeded:'test'}))")
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(url); pg.wait_for_timeout(500)
    ops = lambda: [c['op'] for c in pg.evaluate('__calls')]
    check('asks for notification permission once', ops().count('permission') == 1, ops())
    pg.evaluate("""(()=>{const S=jotitDebug.S;S.settings.quiet=false;S.events.push({id:'e1',name:'Class',at:Date.now()+3*3600e3,prep:20,travel:15});
      S.jots.push({id:'j1',text:'Call dentist',kind:'todo',created:Date.now(),remindAt:Date.now()+3600e3,est:15});jotitDebug.save()})()""")
    pg.wait_for_timeout(700)
    sch = [c for c in pg.evaluate('__calls') if c['op'] == 'schedule']
    items = sch[-1]['items'] if sch else []
    check('hands iOS the reminder list', len(items) >= 8 and all(isinstance(i['at'], (int, float)) and i['id'] and i['group'] for i in items), len(items))
    check('repeats get firmer', any(i.get('firm') for i in items) and any(not i.get('firm') for i in items))
    check('jot reminders carry Done/Snooze', any(i['group'] == 'jot:j1' and i.get('actions') for i in items))
    # Done tapped on the jot's notification while the app was closed
    pg.evaluate("__actions=[{group:'jot:j1',action:'done'}]; document.dispatchEvent(new Event('visibilitychange'))")
    pg.wait_for_timeout(600)
    check('Done from a notification marks the jot done', pg.evaluate("!!jotitDebug.S.jots[0].done"))
    sch2 = [c for c in pg.evaluate('__calls') if c['op'] == 'schedule'][-1]['items']
    check('…and its reminders are dropped', not any(i['group'] == 'jot:j1' for i in sch2))
    key = pg.evaluate("jotitDebug.starts().find(x=>x.id==='e1').key"); pg.evaluate(f"window.jotitAction('{key}','done')"); pg.wait_for_timeout(500)
    check('Done on a plan reminder marks you as on your way', pg.evaluate(f"!!jotitDebug.S.doneKeys['{key}'] && !jotitDebug.starts().some(x=>x.id==='e1')"))
    pg.click('#pad'); pg.wait_for_timeout(100)
    check('trackpad clicks reach the haptics engine', 'haptic' in ops())
    w = [c for c in pg.evaluate('__calls') if c['op'] == 'widget']
    snap = next((c['data'] for c in w if c['data']['starts']), {})
    check('widgets get a snapshot of what\'s coming up', snap and snap['starts'] and all(k in snap['starts'][0] for k in ('label', 'name', 'startBy', 'leaveBy', 'at', 'kind')) and 'items' in snap and 'due' in snap, snap)
    # Canvas: connect from Settings, then Today, reminders and suggestions use what's due
    pg.click('#kHome'); nav(pg, 'settings'); pg.click('[data-act="cvConnect"]'); pg.wait_for_timeout(500)
    check('connecting Canvas syncs what\'s due', pg.evaluate("jotitDebug.S.canvas.connected && jotitDebug.S.canvas.items.length===2"))
    pg.click('#kHome'); nav(pg, 'today'); pg.wait_for_timeout(200)
    pg.click('[data-act="todayMore"]'); pg.wait_for_timeout(120); t = pg.inner_text('#view')
    check('Today shows DUE SOON with unsubmitted work only', 'DUE SOON' in t and 'Essay 2' in t and 'Sketchbook' not in t, t[-400:])
    pg.evaluate("jotitDebug.S.settings.quiet=false")
    sch = pg.evaluate("jotitDebug.buildSchedule()")
    check('reminds the day before and 3 hours before', any(x['title'] == 'Due tomorrow: Essay 2' for x in sch) and any(x['title'] == 'Due in 3 hours: Essay 2' for x in sch), [x['title'] for x in sch if 'Due' in x['title']])
    pg.click('[data-act="openDue"]'); pg.click('[data-act="cvDone"]'); pg.wait_for_timeout(300)
    check('"I did it" crosses it off and drops its reminders', 'Essay 2' not in pg.inner_text('#view') and not any('Essay' in x['title'] for x in pg.evaluate("jotitDebug.buildSchedule()")))
    check('no page errors', not errors, errors)
    b.close()
srv.shutdown(); print(f'\n{sum(ok)}/{len(ok)} passed'); sys.exit(0 if all(ok) else 1)
