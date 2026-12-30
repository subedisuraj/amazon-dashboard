// The Chat page. Messages come as JSON and are written with textContent, so nothing in a campaign name can run as HTML.
import { BRAND, shell, topBar, json, chev } from "./ui.js";
import { state, MAX_MESSAGE } from "./chat.js";

const IDEAS = ["Pause campaigns with no orders", "Which campaigns are over target?", "How much did I make in the last 30 days?", "When do I need to reorder?"];

export function renderChat() {
  const s = state();
  return shell({
    title: `${BRAND} chat`, current: "/chat",
    header: topBar("Chat", "Ask a question or request a change", `<form method="post" action="/chat/new" id="new"${s.messages.length ? "" : " hidden"}><button class="btn">New chat</button></form>`),
    css: `.page{display:flex;flex-direction:column;min-height:calc(100dvh - 64px - env(safe-area-inset-bottom))}main{flex:1;display:flex;flex-direction:column}
#log{flex:1;display:flex;flex-direction:column;gap:20px;padding:12px 20px 24px}.hi{margin-top:auto}.hi h2{font-size:20px;letter-spacing:-.02em}.hi p{margin:4px 0 16px;color:var(--fg-2)}
.idea{display:flex;align-items:center;gap:12px;width:100%;min-height:52px;padding:8px 0;border:0;border-top:1px solid var(--border);background:none;text-align:left;font-weight:500;cursor:pointer}.idea span{flex:1}
.me{align-self:flex-end;max-width:calc(100% - 56px);padding:10px 14px;border-radius:12px;background:var(--muted);overflow-wrap:anywhere;white-space:pre-wrap}.bot{overflow-wrap:anywhere}.bot p+p{margin-top:8px}.bot.bad p{color:var(--danger)}
.card{margin-top:12px;border:1px solid var(--border);border-radius:8px;background:var(--surface);overflow:hidden}.card h3{margin:0;padding:14px 16px 10px;font-size:16px;font-weight:600}
.it{display:flex;align-items:center;gap:12px;min-height:56px;padding:8px 16px;border-top:1px solid var(--border)}.it:first-child{border-top:0}.it>div{flex:1;min-width:0;line-height:1.35}.it>div b{display:block;font-weight:500}.it>b{flex:none;max-width:45%;text-align:right;font-weight:600}
.more{width:100%;min-height:44px;border:0;border-top:1px solid var(--border);background:none;font-size:13px;font-weight:600;color:var(--accent-2);cursor:pointer}
.acts{display:flex;gap:8px;padding:12px 16px 16px;border-top:1px solid var(--border)}.acts .btn{flex:1;min-height:48px;background:none}.acts .btn.primary{flex:1.6;background:var(--fg)}
.end{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:52px;padding:4px 16px;border-top:1px solid var(--border);font-weight:600}.end small{display:block;font-size:13px;font-weight:400;color:var(--fg-2)}.end button{min-width:60px;min-height:44px;padding:0;border:0;background:none;text-align:right;font-weight:600;color:var(--accent-2);cursor:pointer}
#say{position:sticky;bottom:calc(64px + env(safe-area-inset-bottom));padding:12px 20px;border-top:1px solid var(--border);background:var(--bg)}#say form{display:flex;gap:8px}#msg{flex:1;height:48px;padding:0 14px;border-radius:8px}#go{flex:none;width:48px;height:48px;border:0;border-radius:8px;background:var(--fg);color:var(--bg);cursor:pointer}#go:disabled{background:var(--muted);color:var(--fg-2);cursor:default}#go svg{display:block;margin:auto}#oops{margin-bottom:8px;color:var(--danger);font-size:13px}#oops:empty{display:none}
@media(min-width:900px){.page{width:100%;max-width:768px;min-height:calc(100dvh - 102px)}#log{padding:12px 0 24px}#say{bottom:0;padding:12px 0}}`,
    body: `<div id="log" aria-live="polite"></div>
<div id="say"><div id="oops" role="alert"></div><form id="f"><input class="fld" id="msg" aria-label="Message" placeholder="${s.connected ? "Message" : "Not connected yet"}" maxlength="${MAX_MESSAGE}" autocomplete="off"${s.connected ? "" : " disabled"}><button id="go" aria-label="Send" disabled><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 16V4M5 9l5-5 5 5"/></svg></button></form></div>`,
    script: `(function(){
  var S=${json(s)},IDEAS=${json(IDEAS)},CHEV=${json(chev)},open={},sending=false,timer=null,$=function(id){return document.getElementById(id)};
  function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
  function btn(cls,text,fn){var b=el('button',cls,text);b.type='button';b.onclick=fn;return b}
  function say(t){$('oops').textContent=t||''}
  function rows(box,list,key,make){var all=open[key]||list.length<=6;(all?list:list.slice(0,5)).forEach(function(r){box.appendChild(make(r))});if(!all)box.appendChild(btn('more','Show all '+list.length,function(){open[key]=1;draw()}))}
  function item(r,tone){var d=el('div','it'),l=el('div');l.appendChild(el('b','',r.title));l.appendChild(el('span',r.bad?'sub danger-t':'sub',r.detail));d.appendChild(l);if(r.value)d.appendChild(el('b',tone&&tone!=='plain'?tone+'-t':'',r.value));return d}
  function card(c){var b=el('div','card');b.appendChild(el('h3','',c.title));rows(b,c.items,'c'+c.id,function(r){return item(r)});
    if(c.status==='open'){var a=el('div','acts');a.appendChild(btn('btn','Cancel',function(){act('cancel',c,this)}));a.appendChild(btn('btn primary',c.button,function(){act('confirm',c,this)}));b.appendChild(a)}
    else{var e=el('div','end'),t=el('div',c.tone?c.tone+'-t':'',c.end);if(c.message)t.appendChild(el('small','',c.message));e.appendChild(t);if(c.canUndo)e.appendChild(btn('','Undo',function(){act('undo',c,this)}));b.appendChild(e)}
    return b}
  function draw(){var L=$('log');L.textContent='';$('new').hidden=!S.messages.length;
    if(!S.messages.length){var h=el('div','hi');h.appendChild(el('h2','',S.connected?'What do you need?':'Chat is not connected yet'));h.appendChild(el('p','',S.connected?'Ask about your sales, ads, profit or stock. You can also ask for a change, such as pausing a campaign. Nothing changes until you confirm it.':'It needs your Claude sign-in on the server. The steps are in the app README under Chat. Everything else in the app works without it.'));
      if(S.connected)IDEAS.forEach(function(t){var b=btn('idea','',function(){send(t)});b.appendChild(el('span','',t));b.insertAdjacentHTML('beforeend',CHEV);h.appendChild(b)});L.appendChild(h)}
    S.messages.forEach(function(m){if(m.me)return L.appendChild(el('div','me',m.text));var d=el('div','bot'+(m.error?' bad':''));
      m.text.replace(/\\*\\*/g,'').split(/\\n+/).forEach(function(p){if(p.trim())d.appendChild(el('p','',p))});
      if(m.rows){var b=el('div','card');rows(b,m.rows,'m'+m.id,function(r){return item(r,r.tone)});d.appendChild(b)}
      m.cards.forEach(function(c){d.appendChild(card(c))});L.appendChild(d)});
    if(S.busy)L.appendChild(el('div','sub','Looking at your data'));ready()}
  function ready(){$('go').disabled=!S.connected||S.busy||sending||!$('msg').value.trim()}
  function down(){scrollTo(0,document.documentElement.scrollHeight)}
  function pending(){return S.busy||S.messages.some(function(m){return m.cards.some(function(c){return c.status==='applying'||c.status==='undoing'})})}
  function take(s){var n=S.messages.length,b=S.busy;S=s;draw();if(s.messages.length!==n||s.busy!==b)down();clearTimeout(timer);if(pending())timer=setTimeout(load,1500)}
  function call(path,body){return fetch(path,body?{method:'POST',body:new URLSearchParams(body)}:{}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'That did not work.');return j})})}
  function load(){call('/chat/state').then(take).catch(function(){clearTimeout(timer);timer=setTimeout(load,4000)})}
  function send(t){t=t.trim();if(!t||S.busy||sending)return;sending=true;say('');ready();
    call('/chat/send',{text:t}).then(function(s){$('msg').value='';sending=false;take(s)}).catch(function(e){sending=false;say(e.message==='Failed to fetch'?'No connection. Try again.':e.message);ready()})}
  function act(what,c,b){b.parentNode.querySelectorAll('button').forEach(function(x){x.disabled=true});if(what!=='cancel')b.textContent=what==='undo'?'Undoing':'Sending to Amazon';say('');
    call('/chat/'+what,{id:c.id}).then(take).catch(function(e){say(e.message==='Failed to fetch'?'No connection. Checking what happened.':e.message);load()})}
  $('f').onsubmit=function(e){e.preventDefault();send($('msg').value)}; $('msg').oninput=ready;
  document.addEventListener('visibilitychange',function(){if(!document.hidden)load()});
  draw();if(S.messages.length)down();if(pending())timer=setTimeout(load,1500);
})();`,
  });
}
