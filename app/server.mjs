import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash, createHmac, timingSafeEqual, scryptSync } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const STATES=['せいじょう','のみたい','いじょう','そのた'];
const hash=s=>createHash('sha256').update(s).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
const safe=(a,b)=>{const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&timingSafeEqual(x,y)};
const day=t=>new Date(t+9*3600000).toISOString().slice(0,10);
const stamp=t=>new Date(t).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'});
const fail=(status,message)=>Object.assign(new Error(message),{status});
function text(v,max,required=false){if(typeof v!=='string')throw fail(400,'文字列を入力してください');v=v.trim();if(v.length>max||required&&!v)throw fail(400,'入力文字数を確認してください');return v}
function inviteHash(p){const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(p,salt,32).toString('hex')}
function verifyInvite(p,h){const [salt,digest]=h.split(':');return safe(scryptSync(p,salt,32).toString('hex'),digest)}
const html=readFileSync(new URL('./public/index.html',import.meta.url));
const js=readFileSync(new URL('./public/app.js',import.meta.url));
const css=readFileSync(new URL('./public/style.css',import.meta.url));
export function createApp(env=process.env,opts={}){
 const dev=env.APP_MODE==='development', base=new URL(env.BASE_URL||'http://localhost:8894');
 if(!['http:','https:'].includes(base.protocol)||base.pathname!=='/'||base.search||base.hash||base.username||base.password)throw Error('BASE_URL must be an origin');
 if(!dev && (base.protocol!=='https:'||!env.LINE_CHANNEL_ID||!env.LINE_CHANNEL_SECRET||!env.LINE_BOT_TOKEN||!env.LINE_BOT_SECRET||!env.LINE_FRIEND_URL))throw Error('Production requires HTTPS and LINE configuration');
 if(dev && (!env.DEV_LOGIN_KEY||env.DEV_LOGIN_KEY.length<16))throw Error('DEV_LOGIN_KEY must be at least 16 characters');
 if(env.LINE_FRIEND_URL && !/^https:\/\/(lin\.ee|line\.me)\/[^ ]+$/.test(env.LINE_FRIEND_URL))throw Error('Invalid LINE_FRIEND_URL');
 const adminIDs=new Set((env.ADMIN_LINE_IDS||'').split(',').map(x=>x.trim()).filter(Boolean));
 const dbfile=env.DB_PATH||'./data/ishibashi.db';if(dbfile!==':memory:')mkdirSync(dirname(dbfile),{recursive:true});
 const db=new DatabaseSync(dbfile);db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
 db.exec(`
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, line_id TEXT UNIQUE NOT NULL, name TEXT NOT NULL, picture TEXT NOT NULL DEFAULT '', friend INTEGER NOT NULL DEFAULT 0, friend_at INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS rooms(id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, invite TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'せいじょう', note TEXT NOT NULL DEFAULT '', state_day TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by INTEGER REFERENCES users(id));
 CREATE TABLE IF NOT EXISTS members(room_id INTEGER REFERENCES rooms(id), user_id INTEGER REFERENCES users(id), watch INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL, asked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(room_id,user_id));
 CREATE TABLE IF NOT EXISTS presence(room_id INTEGER,user_id INTEGER,last_seen INTEGER NOT NULL,PRIMARY KEY(room_id,user_id),FOREIGN KEY(room_id,user_id) REFERENCES members(room_id,user_id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,room_id INTEGER REFERENCES rooms(id),user_id INTEGER REFERENCES users(id),actor TEXT NOT NULL,kind TEXT NOT NULL,message TEXT NOT NULL,created_at INTEGER NOT NULL,deleted INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS event_room ON events(room_id,id);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),csrf TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS oauth(state TEXT PRIMARY KEY,nonce TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY,count INTEGER NOT NULL,until INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS entry_notice(room_id INTEGER,user_id INTEGER,sent_at INTEGER NOT NULL,PRIMARY KEY(room_id,user_id));
 CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY,event_id INTEGER REFERENCES events(id),room_id INTEGER,user_id INTEGER REFERENCES users(id),message TEXT NOT NULL,retry_key TEXT UNIQUE NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,error TEXT NOT NULL DEFAULT '',UNIQUE(event_id,user_id));
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,admin_id INTEGER,action TEXT NOT NULL,created_at INTEGER NOT NULL);
 `.replaceAll('\\\\',''));
 const get=(sql,...p)=>db.prepare(sql).get(...p),all=(sql,...p)=>db.prepare(sql).all(...p),run=(sql,...p)=>db.prepare(sql).run(...p);
 const clock=opts.now||Date.now;
 const transact=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};
 if(!get('SELECT id FROM rooms WHERE slug=?','ishibashi')){
  if(!env.INITIAL_ROOM_PASSWORD||env.INITIAL_ROOM_PASSWORD.length<4||env.INITIAL_ROOM_PASSWORD.length>128)throw Error('INITIAL_ROOM_PASSWORD required (4-128 characters)');
  run('INSERT INTO rooms(slug,name,invite,state_day,updated_at) VALUES(?,?,?,?,?)','ishibashi','いしばし',inviteHash(env.INITIAL_ROOM_PASSWORD),day(clock()),clock());
 }
 const isAdmin=u=>!!u&&(dev?u.line_id==='dev:admin':adminIDs.has(u.line_id));
 const publicUser=u=>({id:u.id,name:u.name,picture:u.picture,admin:isAdmin(u),friend:!!u.friend});
 const room=slug=>{const r=get('SELECT * FROM rooms WHERE slug=?',slug);if(!r)throw fail(404,'ルームがありません');return r};
 const member=(r,u)=>{const m=get('SELECT * FROM members WHERE room_id=? AND user_id=?',r.id,u.id);if(!m)throw fail(403,'初回認証が必要です');return m};
 const event=(r,u,kind,message,t)=>Number(run('INSERT INTO events(room_id,user_id,actor,kind,message,created_at) VALUES(?,?,?,?,?,?)',r.id,u?.id??null,u?.name??'システム',kind,message,t).lastInsertRowid);
 function reset(r,t){if(r.state_day===day(t))return;const changed=r.state!==STATES[0]||r.note!=='';run('UPDATE rooms SET state=?,note=?,state_day=?,updated_at=?,updated_by=NULL WHERE id=?',STATES[0],'',day(t),t,r.id);if(changed)event(r,null,'reset','午前0時の自動リセット：'+r.state+' → '+STATES[0],t)}
 function enqueue(r,u,id,message,t){for(const m of all('SELECT m.user_id FROM members m JOIN users u ON u.id=m.user_id WHERE m.room_id=? AND m.watch=1 AND m.user_id<>? AND u.blocked=0',r.id,u.id))run('INSERT OR IGNORE INTO outbox(event_id,room_id,user_id,message,retry_key,next_at) VALUES(?,?,?,?,?,?)',id,r.id,m.user_id,stamp(t)+'\n'+message+'\n'+base.origin+'/app/#'+r.slug,randomUUID(),t)}
 function enter(r,u,t){member(r,u);const p=get('SELECT last_seen FROM presence WHERE room_id=? AND user_id=?',r.id,u.id);run('INSERT INTO presence VALUES(?,?,?) ON CONFLICT(room_id,user_id) DO UPDATE SET last_seen=excluded.last_seen',r.id,u.id,t);if(p&&t-p.last_seen<90000)return;const msg=u.name+'さんが「'+r.name+'」ルームに入りました。';const id=event(r,u,'entry',msg,t);const last=get('SELECT sent_at FROM entry_notice WHERE room_id=? AND user_id=?',r.id,u.id);if(!last||t-last.sent_at>=1800000){enqueue(r,u,id,msg,t);run('INSERT INTO entry_notice VALUES(?,?,?) ON CONFLICT(room_id,user_id) DO UPDATE SET sent_at=excluded.sent_at',r.id,u.id,t)}}
 function rate(key,max,window){const t=clock(),a=get('SELECT * FROM attempts WHERE key=?',key);if(a&&a.until>t){if(a.count>=max)throw fail(429,'しばらく待ってから再試行してください');run('UPDATE attempts SET count=count+1 WHERE key=?',key)}else run('INSERT INTO attempts VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET count=1,until=excluded.until',key,1,t+window)}
 function cookies(req){return Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim().split(/=(.*)/s).slice(0,2)).filter(x=>x.length===2))}
 function cookie(res,k,v,age){res.setHeader('Set-Cookie',k+'='+v+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+age+(base.protocol==='https:'?'; Secure':''))}
 function session(req){const raw=cookies(req).ish_session;if(!raw)return null;return get('SELECT u.*,s.csrf,s.token FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.blocked=0',hash(raw),clock())||null}
 function login(res,id,name,picture='',friend=null){let u=get('SELECT * FROM users WHERE line_id=?',id);if(!u){run('INSERT INTO users(line_id,name,picture,friend,friend_at) VALUES(?,?,?,?,?)',id,name,picture,friend?1:0,friend===null?0:clock());u=get('SELECT * FROM users WHERE line_id=?',id)}else{if(u.blocked)throw fail(403,'利用停止中です');run('UPDATE users SET name=?,picture=? WHERE id=?',name,picture,u.id);if(friend!==null)run('UPDATE users SET friend=?,friend_at=? WHERE id=?',friend?1:0,clock(),u.id)}const raw=token(),csrf=token();run('INSERT INTO sessions VALUES(?,?,?,?)',hash(raw),u.id,csrf,clock()+7*86400000);cookie(res,'ish_session',raw,604800)}
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"};
 function send(res,status,value,type='application/json; charset=utf-8'){res.writeHead(status,{...headers,'Content-Type':type});res.end(type.startsWith('application/json')?JSON.stringify(value):value)}
 function redirect(res,url){res.writeHead(303,{...headers,Location:url});res.end()}
 async function raw(req){let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>32768)throw fail(413,'入力が大きすぎます');chunks.push(c)}return Buffer.concat(chunks)}
 async function body(req){if(!String(req.headers['content-type']).startsWith('application/json'))throw fail(415,'JSON required');try{const b=JSON.parse((await raw(req)).toString());if(!b||typeof b!=='object'||Array.isArray(b))throw Error();return b}catch(e){if(e.status)throw e;throw fail(400,'Invalid JSON')}}
 async function remote(url,options={}){return fetch(url,{...options,signal:AbortSignal.timeout(10000)})}
 async function lineJson(url,options){const res=await remote(url,options);if(!res.ok)throw fail(502,'LINE APIとの通信に失敗しました');return res.json()}
 let draining=false;
 async function drain(){if(draining)return;draining=true;try{for(const n of all("SELECT * FROM outbox WHERE status='pending' AND next_at<=? ORDER BY id LIMIT 20",clock())){const u=get('SELECT * FROM users WHERE id=?',n.user_id),m=get('SELECT watch FROM members WHERE room_id=? AND user_id=?',n.room_id,n.user_id);if(!u||u.blocked||!m?.watch||!u.friend&&!dev){run("UPDATE outbox SET status='skipped',error='watch/friend/member inactive' WHERE id=?",n.id);continue}if(dev){run("UPDATE outbox SET status='simulated' WHERE id=?",n.id);continue}try{const res=await remote('https://api.line.me/v2/bot/message/push',{method:'POST',headers:{Authorization:'Bearer '+env.LINE_BOT_TOKEN,'Content-Type':'application/json','X-Line-Retry-Key':n.retry_key},body:JSON.stringify({to:u.line_id,messages:[{type:'text',text:n.message}]})});if(res.ok||res.status===409&&res.headers.has('x-line-accepted-request-id')){run("UPDATE outbox SET status='accepted',attempts=attempts+1,error='' WHERE id=?",n.id);continue}if(res.status!==429&&res.status<500){run("UPDATE outbox SET status='failed',attempts=attempts+1,error=? WHERE id=?",'HTTP '+res.status,n.id);continue}throw Error('HTTP '+res.status)}catch(e){const attempts=n.attempts+1;run('UPDATE outbox SET attempts=?,next_at=?,status=?,error=? WHERE id=?',attempts,clock()+Math.min(3600000,30000*2**attempts),attempts>=5?'failed':'pending',String(e.message).slice(0,200),n.id)}}}finally{draining=false}}
 function tick(){const t=clock();transact(()=>{for(const r of all('SELECT * FROM rooms'))reset(r,t);run('DELETE FROM sessions WHERE expires<=?',t);run('DELETE FROM oauth WHERE expires<=?',t);run('DELETE FROM attempts WHERE until<=?',t)});void drain().catch(e=>console.error('outbox',e.message))}
 const timer=opts.noTimer?null:setInterval(()=>{try{tick()}catch(e){console.error('tick',e.message)}},5000);timer?.unref();
 const server=http.createServer(async(req,res)=>{try{
 const path=new URL(req.url,base).pathname,method=req.method,url=new URL(req.url,base);
 if(method==='GET'&&path==='/health')return send(res,200,{ok:!!get('SELECT 1 AS ok'),mode:dev?'development':'production'});
 if(method==='GET'&&path==='/')return redirect(res,'/app/');
 if(method==='GET'&&path==='/app/')return send(res,200,html,'text/html; charset=utf-8');
 if(method==='GET'&&path==='/app/app.js')return send(res,200,js,'text/javascript; charset=utf-8');
 if(method==='GET'&&path==='/app/style.css')return send(res,200,css,'text/css; charset=utf-8');
 if(method==='POST'&&path==='/webhook/line'&&!dev){const b=await raw(req),signature=createHmac('sha256',env.LINE_BOT_SECRET).update(b).digest('base64');if(!safe(signature,req.headers['x-line-signature']||''))throw fail(401,'Invalid signature');const payload=JSON.parse(b.toString());for(const e of payload.events||[]){if(['follow','unfollow'].includes(e.type)&&typeof e.source?.userId==='string'&&Number.isFinite(e.timestamp))run('UPDATE users SET friend=?,friend_at=? WHERE line_id=? AND friend_at<=?',e.type==='follow'?1:0,e.timestamp,e.source.userId,e.timestamp)}return send(res,200,{ok:true})}
 if(method==='GET'&&path==='/auth/line'&&!dev){const s=token(),nonce=token();run('INSERT INTO oauth VALUES(?,?,?)',hash(s),nonce,clock()+600000);cookie(res,'ish_oauth',s,600);const p=new URLSearchParams({response_type:'code',client_id:env.LINE_CHANNEL_ID,redirect_uri:base.origin+'/auth/callback',state:s,scope:'openid profile',nonce});return redirect(res,'https://access.line.me/oauth2/v2.1/authorize?'+p)}
 if(method==='GET'&&path==='/auth/callback'&&!dev){const s=url.searchParams.get('state')||'',cookieState=cookies(req).ish_oauth||'',o=get('SELECT * FROM oauth WHERE state=? AND expires>?',hash(s),clock());if(!o||!safe(s,cookieState))throw fail(400,'認証セッションが無効です');run('DELETE FROM oauth WHERE state=?',hash(s));cookie(res,'ish_oauth','',0);const code=url.searchParams.get('code');if(!code)throw fail(400,'LINE認証がキャンセルされました');const t=await lineJson('https://api.line.me/oauth2/v2.1/token',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:base.origin+'/auth/callback',client_id:env.LINE_CHANNEL_ID,client_secret:env.LINE_CHANNEL_SECRET})});const claims=await lineJson('https://api.line.me/oauth2/v2.1/verify',{method:'POST',body:new URLSearchParams({id_token:t.id_token,client_id:env.LINE_CHANNEL_ID,nonce:o.nonce})});if(typeof claims.sub!=='string'||!claims.sub||claims.nonce!==o.nonce)throw fail(401,'LINE ID token invalid');let friend=null;try{const f=await lineJson('https://api.line.me/friendship/v1/status',{headers:{Authorization:'Bearer '+t.access_token}});friend=f.friendFlag===true}catch{}login(res,claims.sub,text(claims.name||'LINEユーザー',100,true),typeof claims.picture==='string'&&claims.picture.startsWith('https://')?claims.picture:'',friend);return redirect(res,'/app/')}
 if(method==='GET'&&path==='/api/me'){const u=session(req);return send(res,200,{user:u?publicUser(u):null,csrf:u?.csrf||null,dev,friendUrl:dev?'':env.LINE_FRIEND_URL})}
 if(method==='POST'&&path==='/api/dev-login'&&dev){if(req.headers.origin!==base.origin)throw fail(403,'Origin mismatch');rate('dev:'+req.socket.remoteAddress,30,600000);const b=await body(req);if(!safe(b.key||'',env.DEV_LOGIN_KEY))throw fail(403,'開発キーが違います');const id=text(b.id,20,true);if(!/^[a-zA-Z0-9_-]+$/.test(id))throw fail(400,'Invalid test ID');login(res,'dev:'+id,text(b.name||id,100,true),'',true);return send(res,200,{ok:true})}
 const u=session(req);if(!u)throw fail(401,'ログインしてください');
 if(method!=='GET'){if(req.headers.origin!==base.origin||!safe(req.headers['x-csrf-token']||'',u.csrf))throw fail(403,'リクエストが無効です')}
 if(method==='POST'&&path==='/api/logout'){run('DELETE FROM sessions WHERE token=?',u.token);cookie(res,'ish_session','',0);return send(res,200,{ok:true})}
 if(method==='GET'&&path==='/api/rooms'){return send(res,200,{rooms:all('SELECT r.slug,r.name,CASE WHEN m.user_id IS NULL THEN 0 ELSE 1 END AS joined FROM rooms r LEFT JOIN members m ON r.id=m.room_id AND m.user_id=? ORDER BY r.id',u.id)})}
 const match=path.match(/^\/api\/rooms\/([a-z0-9_-]+)(?:\/([a-z-]+))?(?:\/(\d+))?$/);
 if(match){let r=room(match[1]);const action=match[2]||'',t=clock();
 if(method==='POST'&&action==='join'){const b=await body(req);if(!get('SELECT 1 FROM members WHERE room_id=? AND user_id=?',r.id,u.id)){rate('join:user:'+u.id,5,900000);rate('join:global',100,900000);if(!verifyInvite(text(b.password,128,true),r.invite)||b.consent!==true)throw fail(403,'パスワードまたは同意を確認してください');run('INSERT OR IGNORE INTO members(room_id,user_id,joined_at) VALUES(?,?,?)',r.id,u.id,t)}return send(res,200,{ok:true})}
 const m=member(r,u);
 if(method==='POST'&&action==='enter'){transact(()=>{reset(r,t);enter(r,u,t)});return send(res,200,{ok:true})}
 if(method==='POST'&&action==='heartbeat'){transact(()=>enter(r,u,t));return send(res,200,{ok:true})}
 if(method==='GET'&&action===''){transact(()=>reset(r,t));r=room(match[1]);const members=all('SELECT u.id,u.name,u.picture,m.watch,m.joined_at,CASE WHEN p.last_seen>? THEN 1 ELSE 0 END AS present FROM members m JOIN users u ON u.id=m.user_id LEFT JOIN presence p ON p.room_id=m.room_id AND p.user_id=m.user_id WHERE m.room_id=? AND u.blocked=0 ORDER BY m.joined_at',t-90000,r.id);return send(res,200,{room:{slug:r.slug,name:r.name,state:r.state,note:r.note,updatedAt:r.updated_at,updatedBy:r.updated_by?get('SELECT name FROM users WHERE id=?',r.updated_by)?.name:'システム'},watch:!!m.watch,asked:!!m.asked,members,events:all('SELECT id,user_id,actor,kind,message,created_at FROM events WHERE room_id=? AND deleted=0 ORDER BY id DESC LIMIT 50',r.id)})}
 if(method==='GET'&&action==='events'){const before=Number(url.searchParams.get('before')||Number.MAX_SAFE_INTEGER);if(!Number.isSafeInteger(before)||before<1)throw fail(400,'Invalid cursor');return send(res,200,{events:all('SELECT id,user_id,actor,kind,message,created_at FROM events WHERE room_id=? AND deleted=0 AND id<? ORDER BY id DESC LIMIT 50',r.id,before)})}
 if(method==='POST'&&action==='watch'){const b=await body(req);if(typeof b.enabled!=='boolean')throw fail(400,'Invalid watch');run('UPDATE members SET watch=?,asked=1 WHERE room_id=? AND user_id=?',b.enabled?1:0,r.id,u.id);return send(res,200,{ok:true,friend:!!u.friend})}
 if(method==='POST'&&action==='status'){const b=await body(req),s=b.state,n=text(b.note??'',160);if(!STATES.includes(s))throw fail(400,'状態が無効です');rate('status:'+u.id,20,60000);transact(()=>{reset(r,t);r=room(match[1]);if(r.state===s&&r.note===n)return;run('UPDATE rooms SET state=?,note=?,state_day=?,updated_at=?,updated_by=? WHERE id=?',s,n,day(t),t,u.id,r.id);const msg=u.name+'さんが、'+r.name+'の状態を変更しました：'+r.state+' → '+s+(n?'「'+n+'」':'');const id=event(r,u,'status',msg,t);enqueue(r,u,id,msg,t)});return send(res,200,{ok:true})}
 if(method==='POST'&&action==='comments'){const b=await body(req);rate('comment:'+u.id,20,60000);event(r,u,'comment',text(b.message,500,true),t);return send(res,201,{ok:true})}
 if(method==='DELETE'&&action==='comments'&&match[3]){const e=get('SELECT * FROM events WHERE id=? AND room_id=? AND deleted=0',Number(match[3]),r.id);if(!e||e.kind!=='comment'||e.user_id!==u.id&&!isAdmin(u))throw fail(404,'削除できません');run('UPDATE events SET deleted=1 WHERE id=?',e.id);return send(res,200,{ok:true})}
 }
 if(path.startsWith('/api/admin/')){if(!isAdmin(u))throw fail(403,'管理者専用です');const t=clock();const audit=a=>run('INSERT INTO audit(admin_id,action,created_at) VALUES(?,?,?)',u.id,a,t);
 if(method==='GET'&&path==='/api/admin/overview')return send(res,200,{users:all('SELECT u.id,u.name,u.blocked,u.friend,m.room_id,m.watch FROM users u LEFT JOIN members m ON m.user_id=u.id ORDER BY u.id'),rooms:all('SELECT id,slug,name FROM rooms'),notifications:all('SELECT status,COUNT(*) AS count FROM outbox GROUP BY status'),errors:all("SELECT id,status,error,attempts FROM outbox WHERE status IN ('failed','skipped') ORDER BY id DESC LIMIT 50"),events:all('SELECT id,actor,kind,message,created_at FROM events WHERE deleted=0 ORDER BY id DESC LIMIT 100')});
 if(method==='POST'&&path==='/api/admin/action'){const b=await body(req);transact(()=>{if(b.action==='block'||b.action==='remove'||b.action==='unblock'){const id=Number(b.userId);if(!Number.isSafeInteger(id)||id===u.id||!get('SELECT id FROM users WHERE id=?',id))throw fail(400,'対象ユーザーが無効です');if(b.action==='remove'){const r=room(b.slug);run('DELETE FROM members WHERE room_id=? AND user_id=?',r.id,id);run('DELETE FROM entry_notice WHERE room_id=? AND user_id=?',r.id,id)}else{run('UPDATE users SET blocked=? WHERE id=?',b.action==='block'?1:0,id);if(b.action==='block'){run('DELETE FROM sessions WHERE user_id=?',id);run('DELETE FROM presence WHERE user_id=?',id)}}audit(b.action+':'+id)}else if(b.action==='password'){const r=room(b.slug),p=text(b.password,128,true);if(p.length<4)throw fail(400,'4文字以上必要です');run('UPDATE rooms SET invite=? WHERE id=?',inviteHash(p),r.id);audit('password:'+r.id)}else if(b.action==='delete-event'){const id=Number(b.eventId);if(!Number.isSafeInteger(id))throw fail(400,'IDが無効です');run('UPDATE events SET deleted=1 WHERE id=?',id);audit('delete-event:'+id)}else throw fail(400,'Unknown action')});return send(res,200,{ok:true})}
 }
 throw fail(404,'見つかりません');
 }catch(e){if(!e.status)console.error('request error',e.message);if(!res.headersSent)send(res,e.status||500,{error:e.status?e.message:'サーバーエラー'});else res.end()}});
 server.requestTimeout=30000;server.headersTimeout=15000;
 return {server,db,tick,drain,close:async()=>{if(timer)clearInterval(timer);await new Promise(r=>server.close(r));while(draining)await new Promise(r=>setTimeout(r,20));db.close()}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){const app=createApp();app.server.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log('ISHIBASHI ready'));for(const s of ['SIGINT','SIGTERM'])process.on(s,()=>app.close().then(()=>process.exit(0)))}
