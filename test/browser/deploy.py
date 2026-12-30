"""Creates the contracts from deploy.html with a stand-in wallet, then runs a whole case on them.
   Needs `npx hardhat node`, the local deploy (it sets up the imitated encryption) and Playwright.
   python3 test/browser/deploy.py"""
import json, os, re, sys, threading, http.server
from playwright.sync_api import sync_playwright

class Quiet(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory='site', **k)
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8125), Quiet)
threading.Thread(target=srv.serve_forever, daemon=True).start()
WALLET = re.search(r'WALLET = """(.*?)"""', open('test/browser/live.py').read(), re.S)[1]
old = json.load(open('site/deployment.json'))
json.dump({k: old[k] for k in ('chainId', 'rpcUrl', 'explorer', 'localZama')}, open('site/network.json', 'w'))
os.rename('site/deployment.json', '/tmp/deployment.keep.json')
shots = sys.argv[1] if len(sys.argv) > 1 else None
try:
    with sync_playwright() as p:
        b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 1280, 'height': 900})
        ctx.add_init_script(f'({WALLET})("0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65")')
        pg = ctx.new_page(); errors = []; pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('http://127.0.0.1:8125/live.html'); pg.wait_for_function("document.querySelector('#top').innerText.includes('not on the test network yet')")
        pg.goto('http://127.0.0.1:8125/deploy.html'); pg.wait_for_selector('#s-connect button:enabled')
        def go(step, expect, wait=90000):
            pg.click(f'#s-{step} button')
            pg.wait_for_function("([s,t]) => document.querySelector('#s-'+s+' .out').innerText.includes(t)", arg=[step, expect], timeout=wait)
        go('connect', 'Connected'); assert pg.is_disabled('#s-main button')
        pg.evaluate('window.rejectNext = true'); go('dollar', 'cancelled'); go('dollar', 'Done: 0x'); go('main', 'Done: 0x')
        made = json.loads(pg.input_value('#json')); assert made['lookThrough'].lower() != old['lookThrough'].lower()
        if shots: pg.screenshot(path=f'{shots}/deploy.png', full_page=True)
        pg.reload(); pg.wait_for_selector('#after:not([hidden])'); assert pg.is_disabled('#s-dollar button')
        pg.goto('http://127.0.0.1:8125/live.html'); pg.wait_for_selector('#s-connect button:enabled')
        go('connect', 'Connected'); go('money', '1,000 test dollars'); go('setup', 'test dollars are locked'); go('compute', 'still encrypted')
        go('settle', 'Not cleared'); go('regulator', 'Mr X holds 27%'); go('stranger', 'Refused')
        run = json.loads(pg.input_value('#proofText')); assert run['lookThrough'] == made['lookThrough'] and len(run['record']) >= 4 and run['case'] == 1, run
        if shots: pg.screenshot(path=f'{shots}/run.png', full_page=True)
        assert not errors, errors
        print('deployed from the browser and ran a whole case:', [r[0] for r in run['record']])
        b.close()
finally:
    os.rename('/tmp/deployment.keep.json', 'site/deployment.json'); os.remove('site/network.json')
