#!/usr/bin/env python3
"""Places + live travel: save "Work" from a search, and start times move with what Apple Maps says.
Apple Maps is faked (25 min drive). Fixed clock: Monday 1:05 PM, New York.   Run: python3 tests/travel.py"""
import sys, threading, functools, http.server, os
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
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
NY = ZoneInfo('America/New_York')
FAKE = """window.__eta=[];window.webkit={messageHandlers:{
  jotitNotify:{postMessage:m=>Promise.resolve(m.op==='drain'?{actions:[]}:{ok:true})},
  jotitHaptics:{postMessage:()=>{}},
  jotitCanvas:{postMessage:()=>Promise.resolve({connected:false})},
  jotitPlaces:{postMessage:m=>{
    if(m.op==='search')return Promise.resolve({results:[{name:'Riverside Cafe',addr:'12 Main St',lat:40.7,lng:-74.0}]});
    if(m.op==='here')return Promise.resolve({place:{name:'Home',addr:'5 Oak Ave',lat:40.71,lng:-74.01}});
    if(m.op==='eta'){__eta.push(m);return Promise.resolve({mins:25})}
    return Promise.resolve({})}}}};"""
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, timezone_id='America/New_York', device_scale_factor=2)
    ctx.route('https://fonts.*/**', lambda r: r.abort()); ctx.add_init_script(FAKE)
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.clock.set_fixed_time(datetime(2026, 11, 30, 13, 5, tzinfo=NY)); pg.goto(url); pg.wait_for_timeout(500)
    act = lambda a, arg=None: pg.click(f'[data-act="{a}"]' + (f'[data-arg="{arg}"]' if arg is not None else ''))
    t = pg.evaluate("jotitDebug.nextStart().startBy")
    check('before: get ready for work at 1:45 (15 min travel guess)', datetime.fromtimestamp(t / 1000, NY).strftime('%H:%M') == '13:45')
    nav(pg, 'settings'); act('editPlace', '')
    pg.fill('[data-k="name"]', 'Work'); pg.fill('[data-k="q"]', 'riverside cafe'); act('placeSearch'); pg.wait_for_timeout(200)
    act('placePick', '0'); pg.wait_for_timeout(100)
    act('placeFor', 'Work'); pg.wait_for_timeout(100)
    pg.screenshot(path='/tmp/jot-place.png')
    act('savePlace'); pg.wait_for_timeout(600)
    check('saving the place sets it on every Work entry', pg.evaluate("jotitDebug.S.week.filter(w=>w.name==='Work').every(w=>w.place===jotitDebug.S.places[0].id)"))
    check('asks Apple Maps how long it takes from here', pg.evaluate("__eta.length>=1 && __eta[0].from===null && __eta[0].mode==='drive'"), pg.evaluate("__eta"))
    t = pg.evaluate("jotitDebug.nextStart().startBy")
    check('after: 25 min drive (+3 to park) moves it to 1:32', datetime.fromtimestamp(t / 1000, NY).strftime('%H:%M') == '13:32', datetime.fromtimestamp(t / 1000, NY))
    pg.click('#kHome'); nav(pg, 'today'); pg.wait_for_timeout(200)
    tx = pg.inner_text('#view')
    check('Today says travel is live', 'get ready for work at 1:32 PM' in tx and 'Travel ~28 min right now' in tx, tx[:260])
    pg.screenshot(path='/tmp/jot-travel-today.png')
    # the Monday pick-up: from work to her place
    pg.click('#kHome'); nav(pg, 'plans'); act('editPlug', pg.evaluate("jotitDebug.S.planLib[0].id"))
    pg.evaluate("jotitDebug.S.places.push({id:'gf',name:'Her work',addr:'',lat:40.8,lng:-73.9})"); pg.click('#kBack'); act('editPlug', pg.evaluate("jotitDebug.S.planLib[0].id"))
    act('formOpt', 'place:gf'); act('savePlug'); pg.wait_for_timeout(100)
    pg.evaluate("jotitDebug.render()"); pg.wait_for_timeout(100)
    pg.evaluate("window.__eta=[]"); pg.evaluate("jotitDebug.updateEtas(true)"); pg.wait_for_timeout(500)
    check('pick-up travel is measured from work, not from here', any(e.get('from') and abs(e['from']['lat'] - 40.7) < 1e-6 and abs(e['to']['lat'] - 40.8) < 1e-6 for e in pg.evaluate("__eta")), pg.evaluate("__eta"))
    pk = pg.evaluate("jotitDebug.starts().find(x=>x.kind==='plan')")
    check('…so you arrive 7:28 after leaving work at 7:00', datetime.fromtimestamp(pk['at'] / 1000, NY).strftime('%H:%M') == '19:28' and datetime.fromtimestamp(pk['startBy'] / 1000, NY).strftime('%H:%M') == '19:00', pk)
    check('no page errors', not errors, errors)
    b.close()
srv.shutdown(); print(f'\n{sum(ok)}/{len(ok)} passed'); sys.exit(0 if all(ok) else 1)
