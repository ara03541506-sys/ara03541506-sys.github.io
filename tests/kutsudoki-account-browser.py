"""Local browser QA with an in-page mock server; never sends Supabase writes.
Requires isolated app on 4002 and a disposable Chrome CDP profile on 9227.
"""
import urllib.request, json, socket, base64, os, struct
from urllib.parse import urlsplit

u = urlsplit(json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:9227/json/new?about:blank',method='PUT')))['webSocketDebuggerUrl'])
s = socket.create_connection((u.hostname,u.port),timeout=25)
s.sendall(f'GET {u.path} HTTP/1.1\r\nHost: {u.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n'.encode())
h=b''
while not h.endswith(b'\r\n\r\n'): h+=s.recv(1)
assert b' 101 ' in h,h
seq=0
events=[]
def exact(n):
    data=b''
    while len(data)<n:
        chunk=s.recv(n-len(data))
        if not chunk: raise RuntimeError('Browser disconnected')
        data+=chunk
    return data
def cmd(method,params=None):
    global seq
    seq+=1
    data=json.dumps({'id':seq,'method':method,'params':params or {}}).encode(); mask=os.urandom(4); n=len(data)
    prefix=bytes([129,128|n]) if n<126 else bytes([129,254])+struct.pack('!H',n)
    s.sendall(prefix+mask+bytes(b^mask[i%4] for i,b in enumerate(data)))
    while True:
        a,b=exact(2); n=b&127
        if n==126: n=struct.unpack('!H',exact(2))[0]
        elif n==127: n=struct.unpack('!Q',exact(8))[0]
        data=exact(n)
        if a&15!=1: continue
        message=json.loads(data)
        if message.get('id')==seq:
            assert 'error' not in message,message
            return message['result']
        events.append(message)
def js(expression):
    result=cmd('Runtime.evaluate',{'expression':expression,'returnByValue':True,'awaitPromise':True})
    assert 'exceptionDetails' not in result,result
    return result['result'].get('value')
def frame():
    js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
def screenshot(name,width,height,full=False):
    params={'format':'png','captureBeyondViewport':full}
    if full: params['clip']={'x':0,'y':0,'width':width,'height':height,'scale':1}
    shot=cmd('Page.captureScreenshot',params)
    open('/tmp/'+name+'.png','wb').write(base64.b64decode(shot['data']))

def wait(expression):
    assert js(f"new Promise(resolve=>{{let n=0;const poll=()=>{{if({expression})resolve(true);else if(n++>100)resolve(false);else setTimeout(poll,25)}};poll()}})"),expression

cmd('Page.enable');cmd('Runtime.enable');cmd('Network.enable')
cmd('Page.addScriptToEvaluateOnNewDocument',{'source':r'''
if(location.origin==='http://127.0.0.1:4002') {
  if(!window.name){localStorage.clear();sessionStorage.clear();}
  // window.name is only a disposable mock-server fixture, never used by the app.
  const backend=window.name?JSON.parse(window.name):{records:[],password:'test-password-123'};
  const commit=()=>window.name=JSON.stringify(backend);
  const guest={id:'11111111-1111-4111-8111-111111111111',shoeName:'NIKE Pegasus 41',manufacturer:'NIKE',modelName:'Pegasus 41',
    lifecycle:'active',distance:123,pairLabel:'ゲスト',shareStatus:'private',structuredNames:true,createdAt:'2026-12-01T00:00:00.000Z'};
  if(!localStorage.getItem('qa-seeded')){localStorage.clear();sessionStorage.clear();localStorage.setItem('shoeLifespanRecordsV2',JSON.stringify([guest]));localStorage.setItem('qa-seeded','yes');}
  const account={id:'22222222-2222-4222-8222-222222222222',loginId:'runner',contributorId:'33333333-3333-4333-8333-333333333333'};
  const session=()=>({accessToken:'qa-access-token',refreshToken:'qa-refresh-token-123',expiresAt:Math.floor(Date.now()/1000)+3600});
  const original=window.fetch.bind(window);
  window.qaRequests=[];
  window.fetch=async(url,options={})=>{
    if(!String(url).includes('.supabase.co/'))return original(url,options);
    const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
    if(String(url).includes('/rest/'))return response(String(url).includes('get_shoe_catalog')?[{manufacturer:'NIKE',model_name:'Pegasus 41',shoe_name:'NIKE Pegasus 41'}]:
      [{shoe_name:'NIKE Pegasus 41',sample_count:3,average_km:800,median_km:800,minimum_km:600,maximum_km:900}]);
    const body=JSON.parse(options.body);window.qaRequests.push(body);
    await new Promise(r=>setTimeout(r,30));
    if(!String(url).endsWith('/kutsudoki-account'))return response({ok:true});
    if(body.action==='login'&&body.password!==backend.password)return response({error:'invalid_login'},401);
    if(['register','login','refresh','recover'].includes(body.action)){
      if(body.action==='recover'){
        if(body.recoveryCode!==backend.code)return response({error:'invalid_recovery'},401);
        backend.password=body.newPassword;
      }
      if(body.action==='register')backend.password=body.password;
      const value={account,session:session()};
      if(body.action==='register'||body.action==='recover'){backend.code='KDR1-'+crypto.randomUUID().replaceAll('-','')+'abcdefghijk';value.recoveryCode=backend.code;}
      commit();return response(value);
    }
    if(body.action==='list')return response({records:backend.records,nextOffset:null});
    if(body.action==='save'){
      if(window.qaFailSave)return response({error:'storage_error'},503);
      const old=backend.records.find(r=>r.id===body.record.id);
      if((old?.cloudVersion||0)!==body.expectedVersion)return response({error:'record_conflict'},409);
      const record={...body.record,cloudVersion:(old?.cloudVersion||0)+1};backend.records=backend.records.filter(r=>r.id!==record.id);backend.records.push(record);commit();return response({record});
    }
    if(body.action==='delete'){backend.records=backend.records.filter(r=>r.id!==body.id);commit();return response({ok:true});}
    return response({ok:true});
  };
}
'''})
cmd('Emulation.setDeviceMetricsOverride',{'width':390,'height':960,'deviceScaleFactor':1,'mobile':True})
cmd('Page.navigate',{'url':'http://127.0.0.1:4002/running/shoe-lifespan.html'})
wait("document.querySelector('#open-account')&&!document.querySelector('#open-account').hidden")
js("document.querySelector('#open-account').click();document.querySelector('#account-mode-register').click()")
assert js("document.querySelector('#account-dialog').matches(':modal')")
js("document.querySelector('#account-id').value='runner';document.querySelector('#account-password').value='test-password-123';document.querySelector('#account-password-confirm').value='test-password-123';document.querySelector('#account-form').requestSubmit()")
wait("!document.querySelector('#account-recovery-result').hidden")
wait("!document.querySelector('#account-code-saved').disabled")
assert js("getComputedStyle(document.querySelector('#account-form')).display")=='none'
assert js("document.querySelector('#close-account').disabled")
code=js("document.querySelector('#account-recovery-output').textContent")
assert code.startswith('KDR1-')
assert js("document.querySelectorAll('#records-body details').length")==0
assert not js("JSON.stringify(localStorage).includes('test-password-123')||JSON.stringify(sessionStorage).includes('test-password-123')")
for width in [320,390,760,1440]:
    cmd('Emulation.setDeviceMetricsOverride',{'width':width,'height':960,'deviceScaleFactor':1,'mobile':width<500});frame()
    assert js("document.documentElement.scrollWidth<=innerWidth")
    assert js("document.querySelector('#account-recovery-output').scrollWidth<=document.querySelector('#account-recovery-output').clientWidth")
cmd('Emulation.setDeviceMetricsOverride',{'width':390,'height':960,'deviceScaleFactor':1,'mobile':True});frame()
screenshot('kutsudoki-auth-recovery',390,960)
js("document.querySelector('#account-code-saved').click();document.querySelector('#account-import').click()")
wait("document.querySelectorAll('#records-body details').length===1&&!document.querySelector('#account-logout').disabled")
assert js("window.qaRequests.filter(r=>r.action==='save').length")==1
js("document.querySelector('#account-import').click()")
wait("!document.querySelector('#account-logout').disabled")
assert js("window.qaRequests.filter(r=>r.action==='save').length")==1
js("document.querySelector('#records-body details').open=true;document.querySelector('.shoe-tool__edit-record').click()")
js("document.querySelector('.shoe-tool__record-editor [name=distance]').value='250';window.qaFailSave=true;document.querySelector('.shoe-tool__record-editor').requestSubmit()")
wait("document.querySelector('.shoe-tool__record-editor [role=status]').textContent.includes('保存・取得できません')")
assert js("document.querySelector('.shoe-tool__record-editor [name=distance]').value")=='250'
js("window.qaFailSave=false;document.querySelector('.shoe-tool__record-editor').requestSubmit()")
wait("!document.querySelector('.shoe-tool__record-editor')&&!document.querySelector('#account-logout').disabled")
assert js("JSON.parse(localStorage.getItem('shoeLifespanRecordsV2'))[0].distance")==123
# Simulate closing a private tab: discard the session, reopen and log in again.
js("sessionStorage.clear()")
cmd('Page.reload')
wait("document.querySelector('#open-account')&&!document.querySelector('#open-account').hidden")
js("document.querySelector('#open-account').click();document.querySelector('#account-id').value='runner';document.querySelector('#account-password').value='test-password-123';document.querySelector('#account-form').requestSubmit()")
wait("!document.querySelector('#account-dialog').open&&!document.querySelector('#account-logout').hidden")
js("document.querySelector('#records-body details').open=true")
assert js("document.querySelector('.shoe-tool__card-distance').textContent.includes('250')")
screenshot('kutsudoki-auth-signed-in',390,960)
js("document.querySelector('#account-logout').click()")
wait("!document.querySelector('#open-account').hidden&&!document.querySelector('#account-logout').disabled")
js("document.querySelector('#open-account').click();document.querySelector('#account-mode-recover').click()")
js("document.querySelector('#account-id').value='runner';document.querySelector('#account-password').value='replacement-password';document.querySelector('#account-password-confirm').value='replacement-password'")
js("document.querySelector('#account-recovery-code').value="+json.dumps(code)+";document.querySelector('#account-form').requestSubmit()")
wait("!document.querySelector('#account-recovery-result').hidden")
wait("!document.querySelector('#account-code-saved').disabled")
assert js("document.querySelector('#account-recovery-output').textContent")!=code
assert js("document.querySelector('#account-password').value") == ''
js("document.querySelector('#account-code-saved').click();document.querySelector('#account-logout').click()")
wait("!document.querySelector('#open-account').hidden")
assert not js("localStorage.getItem('kutsudokiAccountSessionV1')||sessionStorage.getItem('kutsudokiAccountSessionV1')")
assert not [event for event in events if event.get('method')=='Runtime.exceptionThrown'],events
requests=[event['params']['request']['url'] for event in events if event.get('method')=='Network.requestWillBeSent']
assert all(url.startswith(('http://127.0.0.1:4002/','data:')) for url in requests),requests
print('PASS: real-browser registration, one-time recovery display, import, failed/successful inline edits, tab-close login restoration, recovery, logout, responsive dialogs and no third-party network requests (mock backend).')
s.close()

