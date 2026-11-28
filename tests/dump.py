#!/usr/bin/env python3
"""Brain dump: dump everything, an AI splits it into cards, Jot-It! snaps them into your week (clash checks, free
time), and nothing is saved until you snap. Fixed clock: Saturday Nov 28 2026, 5 PM, New York.   Run: python3 tests/dump.py"""
import sys, threading, functools, http.server, os, json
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
ITEMS = [
    {'kind': 'event', 'title': 'Dentist', 'date': '2026-12-03', 'time': '15:00', 'minutes': 60},
    {'kind': 'todo', 'title': 'Buy her birthday gift', 'due': '2026-12-04'},
    {'kind': 'routine', 'title': 'Gym', 'days': [1, 3, 5], 'time': '07:00', 'minutes': 60},
    {'kind': 'plan', 'title': 'Groceries', 'after': 'Work', 'days': [6], 'minutes': 45},
    {'kind': 'jot', 'title': 'Call mom'}]
FAKE = """window.__brain=[];window.webkit={messageHandlers:{
  jotitNotify:{postMessage:m=>Promise.resolve(m.op==='drain'?{actions:[]}:{ok:true})},
  jotitHaptics:{postMessage:()=>{}},
  jotitBrain:{postMessage:m=>{__brain.push(m);return Promise.resolve(m.op==='sort'?{items:%s,engine:'claude'}:m.op==='status'?{device:'unsupported',claude:true}:{ok:true})}}}};""" % json.dumps(ITEMS)
errors = []
def page(ctx, fake):
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    if fake: pg.add_init_script(FAKE)
    pg.clock.set_fixed_time(datetime(2026, 11, 28, 17, 0, tzinfo=NY)); pg.goto(url); pg.wait_for_timeout(400)
    return pg
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, timezone_id='America/New_York', device_scale_factor=2)
    ctx.route('https://fonts.*/**', lambda r: r.abort())
    pg = page(ctx, True)
    S = lambda e: pg.evaluate('jotitDebug.S.' + e)
    check('home has a BRAIN DUMP button', pg.locator('[data-act="open"][data-arg="dump"]').count() == 1)
    nav(pg, 'dump'); pg.wait_for_timeout(150)
    pg.fill('#dumpText', 'dentist thurs 3ish, buy her bday gift before sat, start gym mon wed fri at 7, groceries after work saturdays, call mom')
    n0 = (S('events.length'), S('jots.length'), S('routines.length'), S('planLib.length'))
    pg.click('[data-act="dumpSort"]'); pg.wait_for_timeout(400)
    sent = pg.evaluate("__brain.find(m=>m.op==='sort')")
    check('the dump goes to the brain with your week and today’s date', sent and 'Today is Saturday 2026-11-28' in sent['context'] and 'Thu: Work 09:00-18:00' in sent['context'] and sent['prefer'] == 'auto', sent and sent['context'][:200])
    t = pg.inner_text('#view')
    check('five cards, one per thing', pg.locator('.dcard').count() == 5, pg.locator('.dcard').count())
    check('nothing is saved before you snap', (S('events.length'), S('jots.length'), S('routines.length'), S('planLib.length')) == n0)
    check('the dentist clashes with Thursday work, with a free time offered', 'Clashes with Work' in t and 'MOVE TO' in t, t[:400])
    cards = pg.evaluate("jotitDebug.top().cards.map(c=>({k:c.kind,when:c.when,warn:c.warn,t:c.t,fix:c.fix}))")
    gift = cards[1]
    check('the gift gets a reminder in free time before Friday (after you’re off work today)', gift['t'] and datetime.fromtimestamp(gift['t'] / 1000, NY) >= datetime(2026, 11, 28, 18, 0, tzinfo=NY) and 'due Fri' in gift['when'], gift)
    check('the gym routine flags Wednesday (your early Morning routine)', 'Wed' in cards[2]['warn'], cards[2])
    check('groceries hang off Saturday work', cards[3]['k'] == 'plan' and 'after Work' in cards[3]['when'], cards[3])
    pg.screenshot(path='/tmp/jot-dump-cards.png', full_page=True)
    pg.click('[data-act="dumpFix"][data-arg="0"]')
    pg.click('[data-act="dumpFix"][data-arg="2"]')
    pg.click('[data-act="dumpOn"][data-arg="4"]')                     # skip "call mom"
    pg.click('[data-act="dumpKind"][data-arg="1:event"]'); pg.wait_for_timeout(100)
    c1 = pg.evaluate("jotitDebug.top().cards[1]")
    check('switching the to-do to ONE-TIME books it in its free slot', c1['kind'] == 'event' and c1['t'] == gift['t'] and not c1['warn'], c1)
    pg.click('[data-act="dumpKind"][data-arg="1:todo"]'); pg.wait_for_timeout(100)
    check('…and switching back makes it a to-do again', pg.evaluate("jotitDebug.top().cards[1].kind") == 'todo')
    pg.click('[data-act="dumpSnap"]'); pg.wait_for_timeout(200)
    ev = pg.evaluate("jotitDebug.S.events.find(e=>e.name==='Dentist')")
    check('SNAP saves the dentist at the free time, not over work', ev and datetime.fromtimestamp(ev['at'] / 1000, NY).hour != 15 or (ev and datetime.fromtimestamp(ev['at'] / 1000, NY).day != 3), ev)
    gym = pg.evaluate("jotitDebug.S.routines.find(r=>r.name==='Gym')")
    check('…the gym routine on Mon Wed Fri, moved on Wednesday', gym and gym['days'] == [1, 3, 5] and '3' in gym['at'], gym)
    check('…the gift as a to-do with a reminder and deadline', pg.evaluate("!!jotitDebug.S.jots.find(j=>j.text==='Buy her birthday gift'&&j.remindAt&&j.due)"))
    check('…groceries as a plug-in after Saturday work', pg.evaluate("!!jotitDebug.S.planLib.find(p=>p.name==='Groceries'&&p.after&&p.days.join()==='6')"))
    check('…and the skipped card isn’t saved', not pg.evaluate("jotitDebug.S.jots.some(j=>j.text==='Call mom')"))
    check('it goes back home', pg.evaluate("jotitDebug.top().s") == 'home')
    # settings shows the brain choice
    nav(pg, 'settings'); pg.wait_for_timeout(300)
    t = pg.inner_text('#view')
    check('Settings › Brain dump shows both brains and AUTO', 'BRAIN DUMP' in t and 'Claude: connected' in t and 'iPhone 15 Pro' in t and 'AUTO' in t, t[:300])
    # shake: opens a dump from anywhere; shake again with words in it sorts it
    pg.click('#kHome'); pg.wait_for_timeout(100); nav(pg, 'plans'); pg.wait_for_timeout(100)
    pg.evaluate("jotitShake()"); pg.wait_for_timeout(200)
    check('shaking the phone opens a brain dump from anywhere', pg.evaluate("jotitDebug.top().s") == 'dump' and pg.evaluate("document.activeElement.id") == 'dumpText')
    pg.fill('#dumpText', 'call mom'); pg.evaluate("jotitShake()"); pg.wait_for_timeout(400)
    check('shaking again sorts it', pg.locator('.dcard').count() == 5)
    pg.evaluate("jotitShake()"); pg.wait_for_timeout(200)
    check('shaking while reviewing cards leaves them alone', pg.locator('.dcard').count() == 5)
    pg.click('#kHome'); pg.wait_for_timeout(100); pg.evaluate("jotitDebug.S.settings.shake=false"); pg.evaluate("jotitShake()"); pg.wait_for_timeout(150)
    check('…and it can be turned off', pg.evaluate("jotitDebug.top().s") == 'home')
    # no AI at all: the offline sorter still makes sense of it
    pg2 = page(ctx, False); pg = pg2
    nav(pg, 'dump')
    pg.fill('#dumpText', 'dentist thurs 3pm\nbuy gift before sat\nstart gym every mon wed fri 7am\ncall mom')
    pg.click('[data-act="dumpSort"]'); pg.wait_for_timeout(300)
    ks = pg.evaluate("jotitDebug.top().cards.map(c=>c.kind+':'+c.title)")
    check('offline, it still sorts: plan, to-do, routine, jot', ks == ['event:dentist', 'todo:buy gift', 'routine:start gym', 'jot:call mom'], ks)
    check('“Sorted offline” is shown', 'Sorted offline' in pg.inner_text('#view'))
    check('no page errors', not errors, errors)
    b.close()
srv.shutdown(); print(f'\n{sum(ok)}/{len(ok)} passed'); sys.exit(0 if all(ok) else 1)
