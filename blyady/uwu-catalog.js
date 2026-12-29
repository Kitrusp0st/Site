// UwUpad/0pad developer API: official documented metadata endpoint.
// No file downloads, audio URLs, password handling, or private browser scraping.
export const UWU_ORIGIN="https://v0.uwupad.me";
export const UWU_API_URL=UWU_ORIGIN+"/api/v1/sounds";
const str=(v,max=120)=>typeof v==="string"?v.trim().slice(0,max):"";
const first=(...v)=>v.find(x=>typeof x==="string"&&x.trim())||"";
const isExplicit=x=>x===true||x===1||x==="1"||x==="true"||x==="yes";
const obviousAdult=/(?:\b(?:porn\w*|hentai|nsfw|nude|orgasm\w*|sextape|sex tape|rape|nutted)\b|порно|хентай|оргазм|секс(?:уальн|шоп|транс)|изнасил)/iu;
function officialPage(item){
 for(const raw of [item.page_url,item.pageUrl,item.web_url,item.permalink,item.public_url,item.share_url,item.url]){
   if(typeof raw!=="string")continue;
   try{const u=new URL(raw,UWU_ORIGIN);if(u.protocol!=="https:"||!["v0.uwupad.me","uwupad.me","ru.uwupad.me"].includes(u.hostname)||u.username||u.password||/\.(?:mp3|wav|ogg|opus|aac|m4a|flac)(?:$|\?)/i.test(u.pathname)||/\/(?:api|uploads?|media|audio|files|downloads?|stream)\//i.test(u.pathname))continue;return u.href}catch{}
 }
 return UWU_ORIGIN+"/";
}
function findArray(p){
 if(Array.isArray(p))return p;
 if(!p||typeof p!=="object")return [];
 for(const k of ["sounds","items","results","data","records"]){if(Array.isArray(p[k]))return p[k]}
 if(p.data&&typeof p.data==="object")for(const k of ["sounds","items","results","records"]){if(Array.isArray(p.data[k]))return p.data[k]}
 return [];
}
export function normalizeUwu(payload){
 const records=[];
 for(const raw of findArray(payload).slice(0,200)){
  if(!raw||typeof raw!=="object")continue;
  if([raw.explicit,raw.is_explicit,raw.isExplicit,raw.nsfw,raw.flags?.explicit,raw.flags?.nsfw].some(isExplicit))continue;
  const title=str(first(raw.title,raw.name,raw.sound_title),100);
  const category=str(first(typeof raw.category==="string"?raw.category:"",raw.category?.name,raw.category_name,raw.categoryName,raw.genre,raw.sound_type),70)||"Звуки";
  if(!title||obviousAdult.test(title+" "+category)||/adult|nsfw|erotic|порно|взрослые/i.test(category))continue;
  const author=str(first(typeof raw.author==="string"?raw.author:"",raw.author?.username,raw.author?.name,raw.user?.username,raw.uploader?.username,raw.username,raw.uploader_name,raw.creator),60);
  const duration=Number(raw.duration_seconds??raw.duration??raw.length??0);
  const page=officialPage(raw);
  records.push({id:str(String(raw.id??raw.uuid??title+"-"+records.length),100),title,category,author,duration:Number.isFinite(duration)&&duration>=0&&duration<86400?duration:0,page});
 }
 return records.slice(0,100)
}
export async function fetchUwu(key,signal){
 if(typeof key!=="string"||!key.trim()||key.length>512)throw Error("Нужен ключ Developer API 0pad.");
 const r=await fetch(UWU_API_URL,{headers:{"X-API-Key":key.trim(),"Accept":"application/json"},signal,redirect:"error",cache:"no-store"});
 if(!r.ok){if(r.status===401||r.status===403)throw Error("0pad отклонил API-ключ. Проверь его в Developer API.");if(r.status===429)throw Error("Лимит запросов 0pad. Попробуй немного позже.");throw Error("Каталог 0pad недоступен ("+r.status+").")}
 const contentType=r.headers.get("content-type")||"";if(!contentType.includes("json"))throw Error("0pad вернул неподдерживаемый ответ.");
 const raw=await r.json();return normalizeUwu(raw);
}
