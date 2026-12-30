"""Clicks through the live page with a stand-in wallet. Needs: `npx hardhat node`, the local deploy, and Playwright.
   python3 test/browser/live.py"""
import http.server, sys, threading
from playwright.sync_api import sync_playwright

class Quiet(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory='site', **k)
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8123), Quiet)
threading.Thread(target=srv.serve_forever, daemon=True).start()
WALLET = """(account) => { window.rejectNext = false; let id = 1; window.asked = [];
 window.ethereum = { on(){}, async request({method, params}) {
  if (['eth_sendTransaction','eth_signTypedData_v4'].includes(method)) { window.asked.push(method); if (window.rejectNext) { window.rejectNext=false; const e=new Error('User rejected the request.'); e.code=4001; throw e; } }
  if (method === 'eth_requestAccounts') return [account];
  const r = await (await fetch('http://127.0.0.1:8545',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:id++,method,params:params??[]})})).json();
  if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; e.data = r.error.data; throw e; } return r.result; } } }"""
ACCOUNTS = ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', '0x90F79bf6EB2c4f870365E785982E1f101E93b906']
shots = sys.argv[1] if len(sys.argv) > 1 else None
with sync_playwright() as p:
    b = p.chromium.launch()
    for (w, h), account, choice, rule in (((1280, 900), ACCOUNTS[0], 'hidden', 'VN'), ((390, 844), ACCOUNTS[1], 'clean', 'VN'), ((1280, 900), ACCOUNTS[2], 'clean', 'GB')):
        pg = b.new_page(viewport={'width': w, 'height': h}); errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.add_init_script(f'({WALLET})("{account}")')
        pg.goto('http://127.0.0.1:8123/live.html')
        pg.wait_for_selector('#s-connect button:enabled'); pg.wait_for_selector('#finished:not([hidden])')
        assert 'Not cleared' in pg.inner_text('#facts')
        pg.click('#peek'); pg.wait_for_function("document.querySelector('#peekOut').innerText.includes('Refused')", timeout=60000)
        def go(step, expect):
            pg.click(f'#s-{step} button')
            pg.wait_for_function("([s,t]) => document.querySelector('#s-'+s+' .out').innerText.includes(t)", arg=[step, expect], timeout=90000)
        go('connect', 'Connected')
        assert pg.is_disabled('#s-setup button')
        pg.evaluate('window.rejectNext = true'); go('money', 'cancelled')
        go('money', '1,000 test dollars')
        pg.check(f'input[value={choice}]'); pg.select_option('#law', rule)
        go('setup', 'test dollars are locked')
        go('compute', 'still encrypted')
        go('settle', 'Not cleared' if choice == 'hidden' or rule == 'GB' else 'went to Northgate')
        go('regulator', 'Mr X holds 30%' if rule == 'GB' else 'Mr X holds 27%' if choice == 'hidden' else 'Nobody reaches')
        go('stranger', 'Refused')
        asked = pg.evaluate('window.asked')
        assert asked.count('eth_sendTransaction') == 5, asked  # 4 real ones and the one we refused
        assert pg.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not errors, errors
        if shots: pg.screenshot(path=f'{shots}/live{w}.png', full_page=True)
        pg.reload(); pg.wait_for_selector('#finished:not([hidden])')
        print(w, choice, 'rule', rule, 'ok;', 'after reload:', pg.inner_text('#facts .big'))
    b.close()
