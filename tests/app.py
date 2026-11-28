#!/usr/bin/env python3
"""Walks Jot-It! through its screens with the trackpad and taps.   Run: python3 tests/app.py"""
import sys, tempfile, threading, functools, http.server, json
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parent.parent
CHROME = __import__('os').environ.get('CHROME', '/usr/bin/google-chrome')
def nav(pg, s):
    """Open a screen the way you would: from home, things other than the feed live in MENU."""
    sel = f'[data-act="open"][data-arg="{s}"]'
    if not pg.locator(sel).count() and pg.locator('[data-act="open"][data-arg="menu"]').count():
        pg.click('[data-act="open"][data-arg="menu"]'); pg.wait_for_timeout(80)
    pg.locator(sel).first.click()

ok = []
def check(n, c, d=''):
    ok.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n + (f'  [{d}]' if d and not c else ''))
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
H.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    ctx.route('https://fonts.*/**', lambda r: r.abort())
    ctx.add_init_script("if(!localStorage.getItem('jotit.v1'))localStorage.setItem('jotit.v1',JSON.stringify({seeded:'test'}))")
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(url); pg.wait_for_timeout(400)
    shot = lambda n: pg.screenshot(path=f'/tmp/jot-{n}.png')
    def home():
        pg.evaluate('document.activeElement && document.activeElement.blur()'); pg.wait_for_timeout(80); pg.click('#kHome')
    act = lambda a, arg=None: pg.click(f'[data-act="{a}"]' + (f'[data-arg="{arg}"]' if arg is not None else ''))
    check('calm home: one JOT IT DOWN button, today as a feed, everything else in MENU', pg.locator('.dumpbar').count() == 1 and pg.locator('.feed').count() >= 1 and pg.locator('.tile').count() == 0 and pg.locator('[data-arg="menu"]').count() == 1)
    shot('home')
    # trackpad: press the pad's right edge, then its middle
    box = pg.locator('#pad').bounding_box()
    pg.mouse.click(box['x'] + box['width'] * .5, box['y'] + box['height'] * .9); pg.wait_for_timeout(150)
    check('pushing the pad shows a highlight', pg.locator('.foc').count() == 1)
    # trackball: drag down slowly about three steps, then right; a tap picks
    def drag(dx, dy, n, wait=25):
        bx = pg.locator('#pad').bounding_box(); x, y = bx['x'] + bx['width'] / 2, bx['y'] + bx['height'] / 2
        pg.mouse.move(x, y); pg.mouse.down()
        for k in range(1, n + 1): pg.mouse.move(x + dx * k, y + dy * k); pg.wait_for_timeout(wait)
        pg.mouse.up(); pg.wait_for_timeout(120)
    pg.evaluate("document.querySelector('.foc')&&document.querySelector('.foc').classList.remove('foc')")
    pg.click('#kHome'); nav(pg, 'menu'); pg.wait_for_timeout(100)
    drag(0, 4, 12)   # 48px slowly ≈ 2 steps down the menu (TODAY › ROUTINES › PLANS)
    check('dragging the trackball down moves the highlight step by step', 'PLANS' in pg.inner_text('.foc'), pg.inner_text('.foc'))
    drag(4, 0, 7)    # 28px right ≈ 1 step
    check('…and sideways', 'SETTINGS' in pg.inner_text('.foc'), pg.inner_text('.foc'))
    drag(0, -6, 12, 4)   # a quick flick up goes further than a slow drag of the same length
    check('a fast flick covers more ground', any(w in pg.inner_text('.foc') for w in ['TODAY', 'JOT', 'FREE', 'Nothing']), pg.inner_text('.foc'))
    pg.click('#kHome'); pg.wait_for_timeout(100); drag(0, 4, 6); drag(0, 0, 0)
    check('a tap with no slide picks', pg.inner_text('#title').startswith('<'), pg.inner_text('#title'))
    pg.click('#kHome'); pg.wait_for_timeout(100)
    # a plan 2 hours out: free time is shown forwards
    nav(pg, 'plans'); pg.click('[data-act="newPlan"]')
    pg.fill('#plName', 'Class')
    pg.evaluate("document.getElementById('plAt').value=(d=>{d=new Date(Date.now()+2*3600e3);d.setSeconds(0,0);return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,16)})()")
    act('savePlan'); pg.wait_for_timeout(200)
    check('saving a plan says when to start', 'START AT' in pg.inner_text('#toast'), pg.inner_text('#toast'))
    # jot with an estimate, then Today suggests it
    home(); nav(pg, 'jot'); pg.fill('#jotText', 'Reply to advisor'); act('saveJot'); pg.wait_for_timeout(100)
    check('a jot lands in the inbox', 'Reply to advisor' in pg.inner_text('#view'))
    shot('jot')
    home(); nav(pg, 'today'); pg.wait_for_timeout(150)
    t = pg.inner_text('#view')
    check('Today shows free time forwards, and only that (calm)', "FREE FOR" in t and 'then get ready for class at' in t and pg.locator('.blocks i').count() >= 6 and 'LINEUP' not in t and 'SHOW THE REST OF MY DAY' in t, t[:300])
    pg.click('[data-act="todayMore"]'); pg.wait_for_timeout(120); t = pg.inner_text('#view')
    check('…the rest of the day is one tap away', 'LINEUP' in t and 'SHOW LESS' in t, t[-300:])
    check('Today suggests a jot that fits', 'Reply to advisor' in t and 'START IT NOW' in t)
    check('the real event time is hidden by default', 'Class' not in pg.locator('.win').first.inner_text(), pg.locator('.win').first.inner_text())
    shot('today')
    # reminders: built backwards from the plan, wording says when to start
    pg.evaluate('jotitDebug.S.settings.quiet=false')   # the test may run at night
    sch = pg.evaluate("jotitDebug.buildSchedule()")
    titles = [x['title'] for x in sch]
    check('reminders: heads-up + "start getting ready now" + repeats', any(x.startswith('In 10 min: get ready for class') for x in titles) and 'Get ready for class now' in titles and sum(1 for x in sch if x['group'].startswith('ev:')) >= 5, titles[:8])
    check('waiting check-ins during the free time', any(x['group'] == 'wait' for x in sch))
    # Find It
    home(); nav(pg, 'find'); act('newItem'); pg.fill('#itName', 'Keys'); pg.fill('#itWhere', 'Hook by the door'); act('saveItem'); pg.wait_for_timeout(100)
    pg.fill('#findQ', 'key'); pg.wait_for_timeout(100)
    check('Find It finds the keys', 'Hook by the door' in pg.inner_text('#view'))
    shot('find')
    # routine from a template, run it
    home(); nav(pg, 'routines'); act('newRoutine'); shot('routine-setup'); act('saveRoutine'); pg.wait_for_timeout(100)
    check('routine saved', pg.locator('[data-act="openRoutine"]').count() == 1)
    act('openRoutine', pg.get_attribute('[data-act="openRoutine"]', 'data-arg')); act('startRoutine', pg.evaluate("jotitDebug.S.routines[0].id")); pg.wait_for_timeout(150)
    check('running a routine shows step 1 and a timer', 'STEP 1 OF 6' in pg.inner_text('#view') and pg.locator('.pie').count() == 1)
    shot('routine-run')
    for _ in range(6): act('runDone'); pg.wait_for_timeout(40)
    check('finishing logs a run', pg.evaluate("jotitDebug.S.runs.length") == 1)
    # learning: fake three late mornings with slow teeth-brushing
    pg.evaluate("""(()=>{const S=jotitDebug.S,r=S.routines[0];S.runs=[];for(let k=1;k<=3;k++){const d=Date.now()-k*864e5,b=new Date(d);b.setHours(7,52,0,0);
      S.runs.push({rid:r.id,day:'x'+k,start:b.getTime(),end:b.getTime()+40*6e4,took:[2,10,6,6,12,4].map(m=>m*6e4),skipped:[],finished:true})}jotitDebug.save()})()""")
    pg.evaluate('document.activeElement && document.activeElement.blur()'); pg.click('#kBack'); act('openRoutine', pg.evaluate("jotitDebug.S.routines[0].id")); pg.wait_for_timeout(100)
    t = pg.inner_text('#view')
    check('it notices you start later than set', 'You usually start around 7:52 AM' in t, t[:300])
    check('it notices a step takes longer', 'Brush teeth takes you ~6 min, not 3' in t)
    shot('routine-learn')
    act('tipYes', '0'); pg.wait_for_timeout(100)
    check('saying yes updates the routine', pg.evaluate("jotitDebug.S.routines[0].time") == '07:45', pg.evaluate("jotitDebug.S.routines[0].time"))
    # gradual shift maths
    r = pg.evaluate("jotitDebug.routineTime({time:'01:30',shift:{from:'01:30',to:'23:30',step:15,every:4,since:Date.now()-9*864e5}})")
    check('shifting bedtime 1:30 → 11:30 moves 30 min after 9 days', r == '01:00', r)
    home(); nav(pg, 'settings'); shot('settings')
    check('settings toggles work', (act('tog', 'showRealTime') or True) and pg.evaluate("jotitDebug.S.settings.showRealTime") is True)
    pg.reload(); pg.wait_for_timeout(300)
    check('everything is still there after reopening', pg.evaluate("jotitDebug.S.jots.length===1&&jotitDebug.S.items.length===1&&jotitDebug.S.routines.length===1&&jotitDebug.S.events.length===1"))
    check('no page errors', not errors, errors)
    b.close()
srv.shutdown(); print(f'\n{sum(ok)}/{len(ok)} passed'); sys.exit(0 if all(ok) else 1)
