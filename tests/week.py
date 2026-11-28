#!/usr/bin/env python3
"""Your preloaded week: work and classes repeat, the Monday pick-up hangs off work, Today knows when you're busy.
Runs on a fixed clock (a Monday in New York).   Run: python3 tests/week.py"""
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
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, timezone_id='America/New_York', device_scale_factor=2)
    ctx.route('https://fonts.*/**', lambda r: r.abort())
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    def at(h, m):   # Monday Nov 30 2026
        pg.clock.set_fixed_time(datetime(2026, 11, 30, h, m, tzinfo=NY)); pg.reload(); pg.wait_for_timeout(300)
    pg.clock.set_fixed_time(datetime(2026, 11, 30, 11, 0, tzinfo=NY)); pg.goto(url); pg.wait_for_timeout(400)
    S = lambda e: pg.evaluate('jotitDebug.S.' + e)
    check('first run preloads 7 week entries', S('week.length') == 7, S('week.length'))
    check('…the Monday pick-up plug-in, after work', S("planLib[0].name") == 'Pick up my girl' and S("planLib[0].days.join()") == '1')
    check('…and Morning + Night routines', sorted(S("routines.map(r=>r.name)")) == ['Morning', 'Night'])
    nav(pg, 'today'); pg.wait_for_timeout(150)
    pg.click('[data-act="todayMore"]'); pg.wait_for_timeout(120); t = pg.inner_text('#view')
    check('11:00 Monday: in class until 1:00', 'IN CLASS' in t and 'until 1:00 PM' in t and 'Nothing scheduled' not in t, t[:160])
    check('…then get ready for work', 'then get ready for work at 1:45 PM' in t, t[:220])
    check("today's lineup shows class, work and the pick-up", 'LINEUP' in t and 'Pick up my girl' in t and 'after work' in t.lower(), t)
    pg.screenshot(path='/tmp/jot-week-busy.png')
    at(13, 5); nav(pg, 'today'); pg.wait_for_timeout(150)
    t = pg.inner_text('#view')
    check('1:05: free for 40 min, then get ready for work at 1:45', "FREE FOR" in t and '40 MIN' in t and 'get ready for work at 1:45 PM' in t, t[:200])
    pg.screenshot(path='/tmp/jot-week-free.png')
    at(18, 0); nav(pg, 'today'); pg.wait_for_timeout(150)
    t = pg.inner_text('#view')
    check('6:00 at work: then head out to pick up your girl at 7:00', 'AT WORK' in t and 'head out to pick up my girl at 7:00 PM' in t, t[:220])
    pg.evaluate('jotitDebug.S.settings.quiet=false')
    sch = pg.evaluate('jotitDebug.buildSchedule()')
    check('no "still waiting?" pings while at work', not any(x['group'] == 'wait' for x in sch))
    check('pick-up reminder at 7:00 sharp', any(x['title'] == 'Head out to pick up my girl now' and datetime.fromtimestamp(x['at'] / 1000, NY).strftime('%H:%M') == '19:00' for x in sch), [x['title'] for x in sch][:6])
    # Wednesday: early class, so Morning starts at 6:30
    r = pg.evaluate("jotitDebug.routineTime(jotitDebug.S.routines.find(r=>r.name==='Morning'), new Date('2026-12-02T12:00:00-05:00').getTime())")
    check('Wednesday morning routine starts 6:30 for the 8:00 class', r == '06:30', r)
    # switching the plug-in off for the week removes it
    pg.click('#kHome'); nav(pg, 'plans'); pg.wait_for_timeout(100)
    pg.screenshot(path='/tmp/jot-plans.png', full_page=False)
    pg.click('[data-act="togPlug"]'); pg.wait_for_timeout(100)
    check('switching the plug-in off takes it out of today', not pg.evaluate("jotitDebug.starts().some(x=>x.kind==='plan')"))
    pg.click('[data-act="editPlug"]'); pg.click('[data-act="plugToday"]'); pg.wait_for_timeout(100)
    check('…and "plug into today" puts it back just for today', pg.evaluate("jotitDebug.starts().some(x=>x.kind==='plan')"))
    # a second open never re-seeds
    pg.reload(); pg.wait_for_timeout(200)
    check('opening again keeps your edits (no re-seeding)', S('week.length') == 7 and S('planLib[0].on') is False)
    # Go home: a plug-in after "my last thing" lands after whatever ends last each day
    pg.evaluate("jotitDebug.S.planLib.push({id:'gh',name:'Go home',after:'last',time:'12:00',days:[1,2,3,4,5,6],on:true,plugged:[],travel:15,prep:0,mins:15});jotitDebug.save()")
    gh = pg.evaluate("""[30,1,2,3,4,5,6].map(d=>{const day=new Date(d===30?2026:2026,d===30?10:11,d,12).getTime();
        const x=jotitDebug.dayItems(day).find(i=>i.name==='Go home');return x?[new Date(x.at).getHours(),new Date(x.at).getMinutes(),x.after]:null})""")
    check('Go home after my last thing: Mon after the pick-up, Tue after painting, Wed/Thu/Fri/Sat after work, Sun skipped',
          gh == [[20, 0, 'Pick up my girl'], [21, 15, 'Painting class'], [19, 15, 'Work'], [18, 15, 'Work'], [19, 15, 'Work'], [18, 15, 'Work'], None], gh)
    pg.evaluate("jotitDebug.S.planLib=jotitDebug.S.planLib.filter(p=>p.id!=='gh');jotitDebug.save()")
    # hide clock times: blocks and durations only
    pg.evaluate("jotitDebug.S.settings.noClock=true;jotitDebug.save()"); pg.reload(); pg.wait_for_timeout(400)
    import re as _re
    feed = pg.inner_text('#view')
    check('Hide clock times: home has no clock times at all', not _re.search(r'\d:\d\d', feed) and pg.inner_text('#clock') == '' and 'NOW' in feed, feed[:300])
    nav(pg, 'today'); t = pg.inner_text('#view')
    check('…and neither does Today', not _re.search(r'\d:\d\d', t), t[:300])
    check('no page errors', not errors, errors)
    b.close()
srv.shutdown(); print(f'\n{sum(ok)}/{len(ok)} passed'); sys.exit(0 if all(ok) else 1)
