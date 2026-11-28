#!/usr/bin/env python3
"""See-through widgets: pick a Home Screen screenshot, place spots, send the slices to the app.   Run: python3 tests/wall.py"""
import sys, threading, functools, http.server, os, tempfile
from pathlib import Path
from PIL import Image, ImageDraw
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
shot = Path(tempfile.mkdtemp()) / 'home.png'
im = Image.new('RGB', (1179, 2556)); d = ImageDraw.Draw(im)
for y in range(0, 2556, 40): d.rectangle([0, y, 1179, y + 40], fill=(40 + y // 20 % 200, 90, 160))
im.save(shot)
FAKE = """window.__calls=[];window.webkit={messageHandlers:{
  jotitNotify:{postMessage:m=>{__calls.push(m);return Promise.resolve(m.op==='drain'?{actions:[]}:m.op==='wallpaper'?{saved:m.spots.length}:{ok:true})}},
  jotitHaptics:{postMessage:()=>{}}}};"""
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2); ctx.route('https://fonts.*/**', lambda r: r.abort()); ctx.add_init_script(FAKE)
    ctx.add_init_script("if(!localStorage.getItem('jotit.v1'))localStorage.setItem('jotit.v1',JSON.stringify({seeded:'test'}))")
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(url); pg.wait_for_timeout(300)
    act = lambda a, arg=None: pg.click(f'[data-act="{a}"]' + (f'[data-arg="{arg}"]' if arg is not None else ''))
    nav(pg, 'settings'); nav(pg, 'wall')
    pg.set_input_files('#wallFile', str(shot)); pg.wait_for_timeout(800)
    check('picking a screenshot shows it with a first spot', pg.locator('#wallWrap img').count() == 1 and pg.locator('.spotbox').count() == 1)
    W = pg.evaluate("jotitDebug.S.wall")
    check('the screenshot is kept sharp but small (≤1290 wide)', W['iw'] == 1179 and W['ih'] == 2556, (W['iw'], W['ih']))
    # drag spot 1 down and right
    bx = pg.locator('.spotbox').bounding_box(); x0 = pg.evaluate("jotitDebug.S.wall.spots[0].x")
    pg.mouse.move(bx['x'] + 20, bx['y'] + 20); pg.mouse.down(); pg.mouse.move(bx['x'] + 50, bx['y'] + 80, steps=5); pg.mouse.up(); pg.wait_for_timeout(200)
    check('dragging moves the box', pg.evaluate("jotitDebug.S.wall.spots[0].x") > x0)
    act('spotAdd'); act('spotSize', 'medium'); pg.wait_for_timeout(100)
    sp = pg.evaluate("jotitDebug.S.wall.spots[1]")
    h = pg.evaluate("(()=>{const s=jotitDebug.S.wall.spots[1],W=jotitDebug.S.wall;return s.w*W.iw/(338/158)/W.ih})()")
    check('a medium spot keeps the widget shape', sp['size'] == 'medium' and abs(sp['w'] - 0.86) < 1e-6 and 0.15 < h < 0.22, (sp, h))
    act('spotNudge', 'up'); pg.wait_for_timeout(80)
    pg.screenshot(path='/tmp/jot-wall.png')
    act('saveWall'); pg.wait_for_timeout(300)
    call = next((c for c in pg.evaluate('__calls') if c['op'] == 'wallpaper'), None)
    check('saving sends the screenshot and both spots to the app', call and call['image'].startswith('data:image/jpeg') and [s['n'] for s in call['spots']] == [1, 2], call and call['spots'])
    check('spots stay inside the screenshot', call and all(0 <= s['x'] and s['x'] + s['w'] <= 1.0001 and 0 <= s['y'] and s['y'] + s['h'] <= 1.0001 for s in call['spots']))
    pg.reload(); pg.wait_for_timeout(300); pg.evaluate("jotitDebug.go('wall')"); pg.wait_for_timeout(200)
    check('the screenshot and spots are still there after reopening', pg.locator('#wallWrap img').count() == 1 and pg.locator('.spotbox').count() == 2)
    check('no page errors', not errors, errors)
    b.close()
srv.shutdown(); print(f'\n{sum(ok)}/{len(ok)} passed'); sys.exit(0 if all(ok) else 1)
