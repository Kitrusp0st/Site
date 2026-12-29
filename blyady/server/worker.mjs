import {fetchUwu} from "../uwu-catalog.js";
// Standalone Blyady server: Cloudflare Workers + D1, no ChatGPT identity dependency.
// ADMIN_SETUP_KEY and AUTH_PEPPER are secret runtime bindings, never stored in Git.
const demos=new Set(["pop","click","impact","laser","whoosh","spark","ping","spring","zap","knock","glitch","drop"]);
const cats=new Set(["Реакции","Уведомления","Игровые","Эффекты","Мемы","Другое"]);
const clean=(v,n=100)=>typeof v==="string"?v.trim().slice(0,n):"";
const cat=v=>cats.has(v)?v:"Другое";
const url=v=>{try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&u.href.length<=2000?u.href:null}catch{return null}};
const username=v=>clean(v,32).toLowerCase();
const enc=new TextEncoder(),cookieName="__Host-blyady";
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff",...extra}});
const err=(error,status=400)=>json({error},status);
const toHex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
const fromHex=h=>new Uint8Array(h.match(/../g).map(x=>parseInt(x,16)));
const random=()=>toHex(crypto.getRandomValues(new Uint8Array(32)));
const hash=async s=>toHex(await crypto.subtle.digest("SHA-256",enc.encode(s)));
function eq(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return !diff}
async function pwdHash(password,salt,pepper){const key=await crypto.subtle.importKey("raw",enc.encode(password+"\0"+pepper),"PBKDF2",false,["deriveBits"]);return toHex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:fromHex(salt),iterations:100000},key,256))}
const cookie=(token,ttl)=>cookieName+"="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+ttl;
function getToken(req){return req.headers.get("cookie")?.split(";").map(s=>s.trim()).find(s=>s.startsWith(cookieName+"="))?.slice(cookieName.length+1)||""}
function q(db,sql,...params){return db.prepare(sql).bind(...params)}
async function me(req,db){const t=getToken(req);if(!/^[0-9a-f]{64}$/.test(t))return null;return q(db,"SELECT users.id,users.username,users.name,COALESCE(vip.until,0) AS until,CASE WHEN admin.user_id IS NOT NULL THEN 1 ELSE 0 END AS admin FROM sessions JOIN users ON sessions.user_id=users.id LEFT JOIN vip ON users.id=vip.user_id LEFT JOIN admin ON users.id=admin.user_id WHERE sessions.hash=? AND sessions.expires>?",await hash(t),Date.now()).first()}
async function session(db,uid){let t=random();await q(db,"INSERT INTO sessions VALUES (?,?,?)",await hash(t),uid,Date.now()+30*86400000).run();return cookie(t,30*86400)}
async function limited(req,db,action,max=10){const ip=req.headers.get("cf-connecting-ip")||"local";const key=await hash(action+":"+ip);const slot=Math.floor(Date.now()/900000);const r=await q(db,"INSERT INTO limits(key,slot,attempts) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN slot=excluded.slot THEN attempts+1 ELSE 1 END,slot=excluded.slot RETURNING attempts",key,slot).first();return r.attempts>max}
async function known(db,id){return typeof id==="string"&&(demos.has(id)||!!await q(db,"SELECT id FROM sounds WHERE id=?",id).first())}
async function state(req,db){const u=await me(req,db);const s=await q(db,"SELECT id,user_id AS userId,title,category,kind,CASE WHEN kind='link' THEN url ELSE '' END AS url,created FROM sounds ORDER BY created DESC LIMIT 500").all();let result={profile:u?{id:u.id,name:u.name,username:u.username}:null,admin:!!u?.admin,vipUntil:u?.until||0,sounds:s.results,favorites:[],playlists:[],users:[]};if(u){const [f,p,e]=await Promise.all([q(db,"SELECT sound_id FROM favorites WHERE user_id=?",u.id).all(),q(db,"SELECT id,title FROM playlists WHERE user_id=? ORDER BY created DESC",u.id).all(),q(db,"SELECT entries.playlist_id,entries.sound_id FROM entries JOIN playlists ON entries.playlist_id=playlists.id WHERE playlists.user_id=?",u.id).all()]);result.favorites=f.results.map(x=>x.sound_id);result.playlists=p.results.map(x=>({...x,items:e.results.filter(y=>y.playlist_id===x.id).map(y=>y.sound_id)}));if(u.admin)result.users=(await q(db,"SELECT users.id,users.username,users.name,COALESCE(vip.until,0) AS until FROM users LEFT JOIN vip ON users.id=vip.user_id ORDER BY users.created LIMIT 1000").all()).results}return json(result)}
function sameOrigin(req){return req.headers.get("origin")===new URL(req.url).origin}
async function auth(req,env,route){
 const db=env.DB;if(!env.AUTH_PEPPER||env.AUTH_PEPPER.length<32)return err("Сервер авторизации ещё не настроен",503);if(await limited(req,db,"auth",15))return err("Слишком много попыток. Повторите позже.",429);
 const data=await req.json(),login=username(data.username),password=data.password;
 if(!/^[a-z0-9_.-]{3,32}$/.test(login)||typeof password!=="string"||password.length<12||password.length>128)return err("Логин: 3–32 латинских символа. Пароль: 12–128 символов.");
 if(route==="register"){const salt=random(),pass=await pwdHash(password,salt,env.AUTH_PEPPER),uid=crypto.randomUUID();try{await q(db,"INSERT INTO users VALUES (?,?,?,?,?,?)",uid,login,clean(data.name,60)||login,pass,salt,Date.now()).run()}catch{return err("Логин недоступен",409)}return json({ok:true},200,{"set-cookie":await session(db,uid)})}
 const u=await q(db,"SELECT id,password_hash,salt FROM users WHERE username=?",login).first();
 const actual=await pwdHash(password,u?.salt||"0".repeat(64),env.AUTH_PEPPER);if(!u||!eq(actual,u.password_hash))return err("Неверный логин или пароль",401);return json({ok:true},200,{"set-cookie":await session(db,u.id)})
}
async function upload(req,db,u){
 if(Number(req.headers.get("content-length")||0)>11*1024*1024)return err("Файл слишком большой",413);if(await limited(req,db,"upload:"+u.id,8))return err("Слишком много загрузок",429);
 const f=await req.formData(),file=f.get("file"),title=clean(f.get("title"));if(!title||!file||typeof file==="string"||!f.has("rights")||file.size>10*1024*1024||file.size<10)return err("Укажите разрешённый аудиофайл до 10 МБ");
 const ext=file.name.split(".").pop().toLowerCase(),mimes={wav:"audio/wav",mp3:"audio/mpeg",ogg:"audio/ogg",opus:"audio/ogg",m4a:"audio/mp4",flac:"audio/flac",aac:"audio/aac"};
 if(!mimes[ext])return err("Неподдерживаемый формат");
 const b=await file.arrayBuffer(),h=new Uint8Array(b.slice(0,16)),str=String.fromCharCode(...h);
 const good=ext==="wav"?str.startsWith("RIFF")&&str.slice(8,12)==="WAVE":ext==="ogg"||ext==="opus"?str.startsWith("OggS"):ext==="flac"?str.startsWith("fLaC"):ext==="m4a"?str.slice(4,8)==="ftyp":ext==="mp3"?str.startsWith("ID3")||(h[0]===255&&(h[1]&224)===224):h[0]===255&&(h[1]&240)===240;
 if(!good)return err("Файл не соответствует формату");
 const limit=await q(db,"SELECT COALESCE(SUM(size),0) total FROM sounds WHERE user_id=?",u.id).first();if(limit.total+file.size>50*1024*1024)return err("Лимит аккаунта 50 МБ");
 const global=await q(db,"SELECT COALESCE(SUM(size),0) total FROM sounds").first();if(global.total+file.size>350*1024*1024)return err("Бесплатное хранилище заполнено");
 const sid=crypto.randomUUID(),stmts=[q(db,"INSERT INTO sounds (id,user_id,title,category,kind,url,mime,size,created) VALUES (?,?,?,?,?,?,?,?,?)",sid,u.id,title,cat(f.get("category")),"file",ext,mimes[ext],file.size,Date.now())];for(let i=0,part=0;i<b.byteLength;i+=512*1024,part++)stmts.push(q(db,"INSERT INTO audio_chunks VALUES (?,?,?)",sid,part,b.slice(i,i+512*1024)));await db.batch(stmts);return json({ok:true,id:sid})
}
async function audio(req,db,id){
 const s=await q(db,"SELECT title,url,mime,size FROM sounds WHERE id=? AND kind='file'",id).first();if(!s)return err("Звук не найден",404);
 // Stream the bounded audio chunks; never proxy external URLs.
 const chunkSize=512*1024;let lo=0,hi=s.size-1,status=200;const range=req.headers.get("range");
 if(range){let m=/^bytes=(\d+)-(\d*)$/.exec(range);if(!m)return new Response(null,{status:416,headers:{"content-range":"bytes */"+s.size}});lo=Number(m[1]);hi=m[2]?Math.min(Number(m[2]),hi):hi;if(lo>hi||lo>=s.size)return new Response(null,{status:416,headers:{"content-range":"bytes */"+s.size}});status=206}
 const chunks=(await q(db,"SELECT part,data FROM audio_chunks WHERE sound_id=? AND part>=? AND part<=? ORDER BY part",id,Math.floor(lo/chunkSize),Math.floor(hi/chunkSize)).all()).results;
 const headers={"content-type":s.mime,"content-length":String(hi-lo+1),"accept-ranges":"bytes","cache-control":"public, max-age=3600","x-content-type-options":"nosniff"};if(status===206)headers["content-range"]="bytes "+lo+"-"+hi+"/"+s.size;if(new URL(req.url).searchParams.has("download"))headers["content-disposition"]="attachment; filename*=UTF-8''"+encodeURIComponent(s.title+"."+s.url);
 let n=0;const stream=new ReadableStream({pull(controller){if(n>=chunks.length){controller.close();return}const x=chunks[n++],v=new Uint8Array(x.data),base=x.part*chunkSize;controller.enqueue(v.slice(Math.max(0,lo-base),Math.min(v.length,hi-base+1)))}});return new Response(stream,{status,headers})
}
async function act(req,db,u){
 const d=await req.json(),a=d.action,sid=clean(d.id,150);
 if(a==="favorite"){if(!await known(db,sid))return err("Звук не найден",404);if(d.active)await q(db,"INSERT OR IGNORE INTO favorites VALUES (?,?)",u.id,sid).run();else await q(db,"DELETE FROM favorites WHERE user_id=? AND sound_id=?",u.id,sid).run()}
 else if(a==="profile"){const name=clean(d.name,60);if(!name)return err("Укажите имя");await q(db,"UPDATE users SET name=? WHERE id=?",name,u.id).run()}
 else if(a==="playlist"){const title=clean(d.title);if(!title)return err("Укажите название");const c=await q(db,"SELECT COUNT(*) n FROM playlists WHERE user_id=?",u.id).first();if(c.n>=3&&u.until<=Date.now())return err("Бесплатный аккаунт: до 3 плейлистов");if(c.n>=100)return err("Максимум 100 плейлистов");await q(db,"INSERT INTO playlists VALUES (?,?,?,?)",crypto.randomUUID(),u.id,title,Date.now()).run()}
 else if(a==="entry"||a==="deletePlaylist"){if(!await q(db,"SELECT id FROM playlists WHERE id=? AND user_id=?",sid,u.id).first())return err("Плейлист не найден",404);if(a==="deletePlaylist")await db.batch([q(db,"DELETE FROM entries WHERE playlist_id=?",sid),q(db,"DELETE FROM playlists WHERE id=?",sid)]);else{const sound=clean(d.sound,150);if(!await known(db,sound))return err("Звук не найден",404);if(d.active)await q(db,"INSERT OR IGNORE INTO entries VALUES (?,?)",sid,sound).run();else await q(db,"DELETE FROM entries WHERE playlist_id=? AND sound_id=?",sid,sound).run()}}
 else if(a==="link"){const link=url(d.url),title=clean(d.title);if(!link||!title||!d.rights)return err("Укажите разрешённую HTTPS-ссылку");await q(db,"INSERT INTO sounds (id,user_id,title,category,kind,url,mime,size,created) VALUES (?,?,?,?,?,?,?,?,?)",crypto.randomUUID(),u.id,title,cat(d.category),"link",link,"",0,Date.now()).run()}
 else if(a==="deleteSound"){const s=await q(db,"SELECT user_id FROM sounds WHERE id=?",sid).first();if(!s||(!u.admin&&s.user_id!==u.id))return err("Нет доступа",403);await db.batch([q(db,"DELETE FROM audio_chunks WHERE sound_id=?",sid),q(db,"DELETE FROM favorites WHERE sound_id=?",sid),q(db,"DELETE FROM entries WHERE sound_id=?",sid),q(db,"DELETE FROM sounds WHERE id=?",sid)])}
 else if(a==="vip"){if(!u.admin)return err("Только администратор",403);const user=await q(db,"SELECT id FROM users WHERE username=?",username(d.username)).first(),days=Number(d.days);if(!user||!Number.isInteger(days)||days<0||days>3650)return err("Некорректный пользователь или срок");if(!days)await q(db,"DELETE FROM vip WHERE user_id=?",user.id).run();else{const until=Math.max(Date.now(),(await q(db,"SELECT until FROM vip WHERE user_id=?",user.id).first())?.until||0)+days*86400000;await q(db,"INSERT INTO vip VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET until=excluded.until",user.id,until).run()}}
 else if(a==="import"){const p=d.payload;if(!d.rights||!p||typeof p!=="object")return err("Подтвердите права на импорт");const mapped=new Map();for(const l of (Array.isArray(p.links)?p.links:[]).slice(0,50)){const link=url(l?.url),title=clean(l?.title);if(!link||!title)continue;const id=crypto.randomUUID();await q(db,"INSERT INTO sounds (id,user_id,title,category,kind,url,mime,size,created) VALUES (?,?,?,?,?,?,?,?,?)",id,u.id,title,cat(l.category),"link",link,"",0,Date.now()).run();if(typeof l.id==="string")mapped.set(l.id,id)}const resolved=x=>mapped.get(x)||clean(x,150);for(const s of (Array.isArray(p.favorites)?p.favorites:[]).slice(0,100)){const id=resolved(s);if(await known(db,id))await q(db,"INSERT OR IGNORE INTO favorites VALUES (?,?)",u.id,id).run()}const count=(await q(db,"SELECT COUNT(*) n FROM playlists WHERE user_id=?",u.id).first()).n;for(const l of (Array.isArray(p.playlists)?p.playlists:[]).slice(0,Math.max(0,Math.min(10,(u.until>Date.now()?100:3)-count)))){const title=clean(l?.title);if(!title)continue;const id=crypto.randomUUID();await q(db,"INSERT INTO playlists VALUES (?,?,?,?)",id,u.id,title,Date.now()).run();for(const s of (Array.isArray(l.items)?l.items:[]).slice(0,100)){const sid=resolved(s);if(await known(db,sid))await q(db,"INSERT OR IGNORE INTO entries VALUES (?,?)",id,sid).run()}}const name=clean(p.profile?.name,60);if(name)await q(db,"UPDATE users SET name=? WHERE id=?",name,u.id).run()}
 else return err("Неизвестное действие");return json({ok:true})
}
async function uwupad(env,req){
 if(!env.UWUPAD_API_KEY)return err("Серверный ключ 0pad не настроен. Можно подключить собственный ключ в браузере.",503);
 const db=env.DB;
 const cached=await q(db,"SELECT payload,fetched FROM external_cache WHERE key=?","uwupad").first();
 if(cached&&Date.now()-cached.fetched<120000){try{return json({records:JSON.parse(cached.payload)})}catch{}}
 if(await limited(req,db,"uwupad-api",12))return err("Слишком много запросов каталога. Повторите позже.",429);
 // One shared lease keeps concurrent requests within the upstream free quota.
 const lease=await q(db,"INSERT INTO limits(key,slot,attempts) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET slot=excluded.slot,attempts=1 WHERE slot<=? RETURNING slot","uwupad-shared-lease",Date.now(),Date.now()-3000).first();
 if(!lease){if(cached){try{return json({records:JSON.parse(cached.payload),stale:true})}catch{}}return err("Каталог загружается. Повторите через несколько секунд.",429)}
 try{const rows=await fetchUwu(env.UWUPAD_API_KEY,AbortSignal.timeout(12000));await q(db,"INSERT INTO external_cache VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,fetched=excluded.fetched","uwupad",JSON.stringify(rows),Date.now()).run();return json({records:rows})}
 catch(e){if(cached){try{return json({records:JSON.parse(cached.payload),stale:true})}catch{}}return err("Не удалось получить каталог 0pad. Проверьте ключ и доступность API.",502)}
}
export default{async fetch(req,env){
 const u=new URL(req.url),path=u.pathname;if(!path.startsWith("/api/"))return env.ASSETS.fetch(req);
 try{
 if(!env.DB)return err("База данных не настроена",503);const db=env.DB;
 if(req.method==="GET"){if(path==="/api/state")return await state(req,db);if(path==="/api/uwupad")return await uwupad(env,req);if(path.startsWith("/api/audio/"))return await audio(req,db,path.split("/").pop());return err("Не найдено",404)}
 if(req.method!=="POST"||!sameOrigin(req))return err("Недопустимый запрос",403);
 if(Number(req.headers.get("content-length")||0)>11*1024*1024)return err("Запрос слишком большой",413);
 if(path==="/api/login"||path==="/api/register")return await auth(req,env,path.split("/").pop());
 if(path==="/api/logout"){let t=getToken(req);if(t)await q(db,"DELETE FROM sessions WHERE hash=?",await hash(t)).run();return json({ok:true},200,{"set-cookie":cookie("",0)})}
 const user=await me(req,db);if(!user)return err("Войдите в аккаунт",401);
 if(path==="/api/claim"){if(await limited(req,db,"claim",5))return err("Повторите позже",429);const d=await req.json();if(!env.ADMIN_SETUP_KEY||env.ADMIN_SETUP_KEY.length<24||!eq(d.key,env.ADMIN_SETUP_KEY))return err("Неверный ключ",403);const result=await q(db,"INSERT OR IGNORE INTO admin VALUES (1,?)",user.id).run();return result.meta.changes?json({ok:true}):err("Администратор уже назначен",409)}
 if(path==="/api/upload")return await upload(req,db,user);
 if(path==="/api/action"){if(await limited(req,db,"action:"+user.id,120))return err("Слишком много запросов",429);return await act(req,db,user)}
 return err("Не найдено",404)
 }catch(e){console.error("Blyady operation failed",e?.message);return err("Операция не выполнена",500)}
}}
