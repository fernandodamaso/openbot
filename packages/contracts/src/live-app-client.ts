import {
  LIVE_ANSWER_IV_BYTES,
  LIVE_ANSWER_KEY_INFO,
  LIVE_APP_PATH,
  LIVE_CLOSE,
  LIVE_LIMITS,
  LIVE_PAUSE_FILE,
  LIVE_ROOM_PARAMETER,
} from "./live-apps";

export const LIVE_PRACTICE_KEY = "openbot:live";
const ANSWER_TEXT_LIMIT = 10_000;
const LAST_BATCHES = 15;

const PRACTICE_SERVER = `
const practiceServer=(answered)=>{
const rooms=new Map(),watchers=new Set(),waiting=[];
let newest="",saved={shared:{},scores:{}};
try{const kept=JSON.parse(localStorage.getItem(practiceKey));if(kept&&kept.shared&&kept.scores)saved=kept;}catch{}
const keep=()=>{try{localStorage.setItem(practiceKey,JSON.stringify(saved));}catch{}};
const copy=(value)=>JSON.parse(JSON.stringify(value===undefined?null:value));
const refuse=(reason)=>{throw problem(reason);};
const publish=(event)=>{for(const deliver of watchers)deliver([event]);};
const top=(board,lowest,token)=>{
const rows=Object.entries(saved.scores[board]||{}).map(([owner,row])=>({you:owner===token,name:row.name,score:row.score}));
rows.sort((a,b)=>lowest?a.score-b.score:b.score-a.score);
return rows.map((row,index)=>Object.assign({rank:index+1},row));
};
const call=(method,path,body)=>{
if(path==="answers"){answered(copy(body));return {ok:true};}
if(path==="shared"){
if(method==="GET")return {values:copy(saved.shared)};
const key=body.key;
if(body.op==="remove"){delete saved.shared[key];keep();publish({t:"remove",k:key});return {value:null};}
if(!Object.hasOwn(saved.shared,key)&&Object.keys(saved.shared).length>=limits.sharedKeys)refuse("full");
if(body.op==="add"){const now=saved.shared[key];saved.shared[key]=(typeof now==="number"?now:0)+body.amount;}
else saved.shared[key]=copy(body.value);
keep();publish({t:"set",k:key,v:copy(saved.shared[key])});
return {value:copy(saved.shared[key])};
}
if(path==="scores"){
if(method==="POST"){
const board=saved.scores[body.board]||(saved.scores[body.board]={});
const old=board[body.token];
const better=!old||(body.lowest?body.score<old.score:body.score>old.score);
board[body.token]={name:body.name||(old?old.name:""),score:better?body.score:old.score};
keep();
}
const all=top(body.board,body.lowest,body.token);
return {top:all.slice(0,body.limit||10),you:all.find((row)=>row.you)||null};
}
return refuse("missing");
};
const fill=(room,key,value)=>{
if(value===null){delete room.state[key];return true;}
const next=Object.assign({},room.state,{[key]:copy(value)});
const entries=Object.entries(next);
if(entries.length>limits.roomKeys||entries.reduce((size,[name,item])=>size+name.length+JSON.stringify(item).length,0)>limits.roomCharacters)return false;
room.state=next;
return true;
};
const enter=(room,name,deliver,closed)=>{
if(room.players.size>=room.max){closed(closeCodes.full);return null;}
const id=hex(6);
const events=(list,except)=>{for(const [other,player] of room.players)if(other!==except)player.deliver(copy(list));};
const player={id,name,value:null};
room.players.set(id,{player,deliver,closed});
deliver([{t:"hello",id,code:room.code,host:[...room.players.keys()][0],players:copy([...room.players.values()].map((item)=>item.player)),state:copy(room.state)}]);
events([{t:"join",player:copy(player)}],id);
return {
send:(requests)=>{
if(!room.players.has(id))return;
for(const request of requests){
if(request.t==="set"){if(fill(room,request.k,request.v))events([{t:"set",k:request.k,v:request.v,by:id}]);else deliver([{t:"set",k:request.k,v:Object.hasOwn(room.state,request.k)?copy(room.state[request.k]):null,by:id}]);}
else if(request.t==="me"){player.value=copy(request.v);events([{t:"me",id,v:request.v}],id);}
else if(request.t==="send"){
if(request.to){const other=room.players.get(request.to);if(other)other.deliver(copy([{t:"msg",from:id,d:request.d}]));}
else events([{t:"msg",from:id,d:request.d}],id);
}
}
},
close:()=>{if(room.players.delete(id))events([{t:"leave",id,host:[...room.players.keys()][0]||""}]);}
};
};
const open=(path,query,deliver,closed)=>{
if(path==="shared/live"){
watchers.add(deliver);
deliver([{t:"all",values:copy(saved.shared)}]);
return {send:()=>{},close:()=>watchers.delete(deliver)};
}
let member=null,left=false;
const begin=(code)=>{
if(left)return;
if(!rooms.has(code)){
if(query.existing){closed(closeCodes.missing);return;}
rooms.set(code,{code,max:query.max,players:new Map(),state:{}});
}
newest=code;
member=enter(rooms.get(code),query.name,deliver,closed);
if(member)for(const next of waiting.splice(0))next(code);
};
if(query.code)begin(query.code);
else if(!query.guest)begin(newCode());
else if(newest)begin(newest);
else waiting.push(begin);
return {send:(requests)=>{if(member)member.send(requests);},close:()=>{left=true;if(member)member.close();}};
};
return {call,open};
};
const practiceWire=(role,relay,answered)=>{
if(role!=="guest"){
const server=practiceServer(answered);
const guests=new Map();
if(relay)relay.send({ready:true});
if(relay)relay.receive((message)=>{
const id=message.id;
if(message.do==="call"){
let answer;
try{answer={id,result:server.call(message.method,message.path,message.body)};}catch(error){answer={id,reason:error.reason||"failed"};}
relay.send(answer);
}else if(message.do==="open")guests.set(id,server.open(message.path,Object.assign({},message.query,{guest:true}),(events)=>relay.send({id,events}),(code)=>relay.send({id,closed:code})));
else if(message.do==="data"){const guest=guests.get(id);if(guest)guest.send(message.requests);}
else if(message.do==="close"){const guest=guests.get(id);guests.delete(id);if(guest)guest.close();}
else if(message.do==="gone"){for(const guest of guests.values())guest.close();guests.clear();}
});
return {
call:async(method,path,body)=>server.call(method,path,body),
open:(path,query,deliver,closed)=>{const later=(run)=>(value)=>setTimeout(()=>run(value));let line=null;setTimeout(()=>{line=server.open(path,query,later(deliver),later(closed));});return {send:(requests)=>{if(line)line.send(requests);},close:()=>{if(line)line.close();}};}
};
}
let next=1;
const calls=new Map(),lines=new Map();
relay.send({do:"gone"});
relay.receive((message)=>{
if(message.ready){
const lost=[...lines.values()];
lines.clear();
for(const line of lost)line.closed(1001);
return;
}
const waiting=calls.get(message.id),line=lines.get(message.id);
if(waiting){calls.delete(message.id);if(message.reason)waiting.reject(problem(message.reason));else waiting.resolve(message.result);}
if(line&&message.events)line.deliver(message.events);
if(line&&message.closed){lines.delete(message.id);line.closed(message.closed);}
});
return {
call:(method,path,body)=>new Promise((resolve,reject)=>{const id=next++;calls.set(id,{resolve,reject});relay.send({do:"call",id,method,path,body});}),
open:(path,query,deliver,closed)=>{
const id=next++;
lines.set(id,{deliver,closed});
relay.send({do:"open",id,path,query});
return {send:(requests)=>relay.send({do:"data",id,requests}),close:()=>{lines.delete(id);relay.send({do:"close",id});}};
}
};
};
`;

const HOSTED_WIRE = `
let shownUntil=0;
const pausedUntil={room:0,all:0};
const isPaused=(path)=>Date.now()<Math.max(pausedUntil.all,path==="room"?pausedUntil.room:0);
const showPause=(path,opensAt)=>{
if(!(opensAt>Date.now()))return;
const part=path==="room"?"room":"all";
pausedUntil[part]=Math.max(pausedUntil[part],opensAt);
if(opensAt<=shownUntil)return;
shownUntil=opensAt;
import(new URL(base+${JSON.stringify(LIVE_PAUSE_FILE)},location.origin).href).then((screen)=>screen.show(opensAt)).catch(()=>{});
};
const hostedWire=()=>({
call:async(method,path,body)=>{
if(isPaused(path))throw problem("limit");
let address=base+path;
const init={method,headers:{}};
if(method==="GET"){const query=new URLSearchParams();for(const [name,value] of Object.entries(body||{}))if(value!==undefined&&value!==null)query.set(name,String(value));if(String(query))address+="?"+query;}
else{init.headers["Content-Type"]="application/json";init.body=JSON.stringify(body);}
let response;
try{response=await fetch(address,init);}catch{throw problem("offline");}
const answer=await response.json().catch(()=>({}));
if(!response.ok){showPause(path,answer.opensAt);throw problem(answer.reason||"failed");}
return answer;
},
open:(path,query,deliver,closed)=>{
if(isPaused(path)){const refusal=setTimeout(()=>closed(closeCodes.limit,true));return {send:()=>{},close:()=>clearTimeout(refusal)};}
const address=new URL(base+path,location.href);
address.protocol=address.protocol==="https:"?"wss:":"ws:";
for(const [name,value] of Object.entries(query))if(value)address.searchParams.set(name,String(value));
const socket=new WebSocket(address);
const beat=setInterval(()=>{if(socket.readyState===1)socket.send("ping");},25000);
socket.onmessage=(event)=>{if(event.data!=="pong"){let events=[];try{events=JSON.parse(event.data);}catch{}deliver(events);}};
socket.onclose=(event)=>{clearInterval(beat);if(event.code===closeCodes.limit)showPause(path,Number(event.reason));closed(event.code,Number(event.reason)>0);};
return {send:(requests)=>{if(socket.readyState===1)socket.send(JSON.stringify(requests));},close:()=>{clearInterval(beat);socket.onclose=null;socket.close(1000);}};
}
});
const seal=async(fields)=>{
const decode=(text)=>Uint8Array.from(atob(text),(letter)=>letter.charCodeAt(0));
const crypt=crypto.subtle,curve={name:"ECDH",namedCurve:"P-256"};
const theirs=await crypt.importKey("raw",decode(options.publicKey),curve,false,[]);
const pair=await crypt.generateKey(curve,true,["deriveBits"]);
const own=new Uint8Array(await crypt.exportKey("raw",pair.publicKey));
const secret=await crypt.importKey("raw",await crypt.deriveBits({name:"ECDH",public:theirs},pair.privateKey,256),"HKDF",false,["deriveKey"]);
const key=await crypt.deriveKey({name:"HKDF",hash:"SHA-256",salt:own,info:new TextEncoder().encode(${JSON.stringify(LIVE_ANSWER_KEY_INFO)})},secret,{name:"AES-GCM",length:256},false,["encrypt"]);
const iv=crypto.getRandomValues(new Uint8Array(${LIVE_ANSWER_IV_BYTES}));
const text=new Uint8Array(await crypt.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(JSON.stringify(fields))));
const all=new Uint8Array(own.length+iv.length+text.length);
all.set(own);all.set(iv,own.length);all.set(text,own.length+iv.length);
let letters="";
for(const byte of all)letters+=String.fromCharCode(byte);
return btoa(letters);
};
`;

const LIVE_API = `
const wait=(longest,first,tries)=>Math.min(longest,first*2**tries)*(0.5+Math.random()/2);
const wire=practice?practiceWire(practice.role,practice.relay,practice.answered):hostedWire();
const page=new URL(location.href);
const invited=practice?null:cleanCode(page.searchParams.get(roomParameter));
const kept=(area,key,fresh)=>{
try{const old=window[area].getItem(key);if(old&&!fresh&&/^[a-f0-9]{32}$/.test(old))return old;const token=hex(16);window[area].setItem(key,token);return token;}catch{return hex(16);}
};
let roomToken="";
const playerToken=()=>{
if(roomToken)return roomToken;
const arrival=performance.getEntriesByType("navigation")[0];
return roomToken=kept("sessionStorage","openbot:player",arrival&&arrival.type==="navigate");
};
const scoreToken=()=>kept("localStorage","openbot:me");
const keyName=(key)=>{key=String(key);if(!key||key.length>limits.keyCharacters||key==="__proto__")throw problem("name");return key;};
const plain=(value,limit)=>{const text=JSON.stringify(value===undefined?null:value);if(text===undefined||text.length>limit)throw problem("large");return JSON.parse(text);};
const listeners=()=>{
const all=new Map();
return {
on:(name,run)=>{if(typeof run!=="function")throw new TypeError("Give a function to on().");if(!all.has(name))all.set(name,new Set());all.get(name).add(run);return ()=>{all.get(name).delete(run);};},
emit:(name,...values)=>{for(const run of [...(all.get(name)||[])]){try{run(...values);}catch(error){setTimeout(()=>{throw error;});}}}
};
};
const reasons={[closeCodes.full]:"full",[closeCodes.limit]:"limit",[closeCodes.ended]:"ended",[closeCodes.missing]:"missing",[closeCodes.replaced]:"replaced",[closeCodes.tooFast]:"limit"};
const joinRoom=(settings)=>new Promise((resolve,reject)=>{
settings=settings||{};
const typed=settings.code===undefined||settings.code===null||settings.code===""?null:cleanCode(settings.code);
if(settings.code&&!typed){reject(problem("missing"));return;}
let code=typed||invited||"",moves=0;
const name=String(settings.name||"").trim().slice(0,limits.nameCharacters);
const max=Math.min(limits.playersPerRoom,Math.max(2,Math.trunc(Number(settings.max))||limits.playersPerRoom));
const events=listeners();
let me="",host="",line=null,over=false,joined=false,tries=0,timer=0,sent=-50;
let state={},shown=null,mine=null;
const members=new Map(),own=new Map(),sets=new Map(),messages=[];
let sendMe=false;
const view=(member)=>Object.freeze({id:member.id,name:member.name,data:member.value,isMe:member.id===me,isHost:member.id===host});
const hasWaiting=()=>sendMe||sets.size>0||messages.length>0;
const nextBatch=()=>{
const batch=[];
let size=2;
const add=(request)=>{
size+=JSON.stringify(request).length+1;
if(batch.length&&size>limits.batchCharacters)return false;
batch.push(request);
return true;
};
if(sendMe&&add({t:"me",v:mine}))sendMe=false;
for(const [k,v] of [...sets].slice(0,8)){
if(!add({t:"set",k,v}))return batch;
sets.delete(k);own.set(k,(own.get(k)||0)+1);
}
for(let left=8;left&&messages.length&&add(messages[0]);left-=1)messages.shift();
return batch;
};
const flush=()=>{
timer=0;
if(!line||!joined||!hasWaiting())return;
sent=performance.now();
line.send(nextBatch());
if(hasWaiting())schedule();
};
const schedule=()=>{if(!timer)timer=setTimeout(flush,Math.max(0,sent+50-performance.now()));};
const change=(key,value)=>{if(value===null||value===undefined)delete state[key];else state[key]=value;shown=null;events.emit("state",key,value===undefined?null:value);};
const finish=(reason)=>{
if(over)return;
over=true;clearTimeout(timer);
if(joined||room.opened)events.emit("closed",reason);else reject(problem(reason));
};
const receive=(list)=>{
for(const event of list){
if(event.t==="hello"){
me=event.id;host=event.host;code=event.code;joined=true;tries=0;own.clear();
members.clear();for(const member of event.players)members.set(member.id,member);
state=Object.assign({},event.state);shown=null;
if(mine!==null){members.get(me).value=mine;sendMe=true;}
if(!practice){page.searchParams.set(roomParameter,code);try{history.replaceState(history.state,"",page);}catch{}}
if(room.opened){events.emit("connection",true);events.emit("players",room.players);for(const key of Object.keys(state))events.emit("state",key,state[key]);}
else{room.opened=true;resolve(room.api);}
schedule();
}else if(event.t==="join"){members.set(event.player.id,event.player);events.emit("players",room.players);}
else if(event.t==="leave"){members.delete(event.id);host=event.host;events.emit("players",room.players);}
else if(event.t==="set"){
const sent=own.get(event.k)||0;
if(event.by===me){
if(sent>1){own.set(event.k,sent-1);continue;}
own.delete(event.k);
const now=Object.hasOwn(state,event.k)?state[event.k]:null;
if(!sets.has(event.k)&&JSON.stringify(now)!==JSON.stringify(event.v))change(event.k,event.v);
continue;
}
if(!sent&&!sets.has(event.k))change(event.k,event.v);
}else if(event.t==="me"){const member=members.get(event.id);if(member){member.value=event.v;events.emit("player",view(member));}}
else if(event.t==="msg"){const member=members.get(event.from);events.emit("message",event.d,member?view(member):null);}
}
};
const connect=()=>{
line=wire.open("room",{code,name,max,token:playerToken(),existing:typed&&settings.existing&&!room.opened?1:0},receive,(closeCode,paused)=>{
line=null;
const lost=joined;joined=false;
if(over)return;
if(closeCode===closeCodes.full&&!typed&&!practice&&!room.opened&&moves++<4){code="";connect();return;}
if(reasons[closeCode]&&!(closeCode===closeCodes.limit&&!paused&&room.opened&&tries<7))return finish(reasons[closeCode]);
if(tries>=(room.opened?7:2))return finish("offline");
if(lost)events.emit("connection",false);
setTimeout(()=>{if(!over)connect();},wait(8000,400,tries++));
});
};
const room={opened:false,get players(){return [...members.values()].map(view);}};
const link=()=>{if(practice)return "https://openbot.site/?"+roomParameter+"="+code;const address=new URL(page);address.searchParams.set(roomParameter,code);return address.href;};
room.api=Object.freeze({
get code(){return code;},
get link(){return link();},
get qr(){return practice?practiceQr:base+"qr?room="+code;},
get me(){return members.has(me)?view(members.get(me)):null;},
get host(){return members.has(host)?view(members.get(host)):null;},
get isHost(){return !!me&&me===host;},
get players(){return room.players;},
get state(){return shown||(shown=Object.freeze(Object.assign({},state)));},
set:(key,value)=>{key=keyName(key);value=plain(value,limits.valueCharacters);sets.set(key,value);change(key,value);schedule();},
setMe:(value)=>{mine=plain(value,limits.valueCharacters);sendMe=true;const member=members.get(me);if(member)member.value=mine;schedule();},
send:(data,to)=>{if(messages.length<limits.batchRequests)messages.push({t:"send",to:to?String(to.id||to):null,d:plain(data,limits.valueCharacters)});schedule();},
on:events.on,
leave:()=>{
for(let left=${LAST_BATCHES};left&&line&&joined&&hasWaiting();left-=1)line.send(nextBatch());
over=true;clearTimeout(timer);if(line)line.close();line=null;
},
invite:async()=>{
if(practice)return false;
const address=link();
if(navigator.share){try{await navigator.share({title:document.title,url:address});return true;}catch(error){if(error&&error.name==="AbortError")return false;}}
try{await navigator.clipboard.writeText(address);return true;}catch{return false;}
}
});
connect();
});
const shared=(()=>{
const watching=new Set();
let values=null,line=null,tries=0;
const tell=()=>{const all=Object.freeze(Object.assign({},values));for(const run of [...watching]){try{run(all);}catch(error){setTimeout(()=>{throw error;});}}};
const connect=()=>{
line=wire.open("shared/live",{},(list)=>{
for(const event of list){
if(event.t==="all"){values=Object.assign({},event.values);tries=0;}
else if(event.t==="set"&&values)values[event.k]=event.v;
else if(event.t==="remove"&&values)delete values[event.k];
}
if(values)tell();
},(closeCode)=>{line=null;if(closeCode===closeCodes.ended||closeCode===closeCodes.missing)return;if(closeCode===closeCodes.full||closeCode===closeCodes.limit)tries=Math.max(tries,6);if(watching.size)wire.call("GET","shared").then((answer)=>{if(!line&&watching.size){values=Object.assign({},answer.values);tell();}},()=>{});if(watching.size)setTimeout(()=>{if(!line&&watching.size)connect();},wait(30000,500,tries++));});
};
const send=async(change)=>{const answer=await wire.call("POST","shared",change);return answer.value;};
const all=async()=>values&&line?Object.assign({},values):(await wire.call("GET","shared")).values;
return Object.freeze({
all,
get:async(key)=>{const found=await all();return Object.hasOwn(found,key)?found[key]:null;},
set:(key,value)=>send({op:"set",key:keyName(key),value:plain(value,limits.valueCharacters)}),
add:(key,amount)=>send({op:"add",key:keyName(key),amount:amount===undefined?1:Number(amount)}),
remove:(key)=>send({op:"remove",key:keyName(key)}),
on:(run)=>{
if(typeof run!=="function")throw new TypeError("Give a function to on().");
watching.add(run);
if(!line)connect();else if(values)setTimeout(()=>{if(watching.has(run))run(Object.freeze(Object.assign({},values)));});
return ()=>{watching.delete(run);if(!watching.size&&line){line.close();line=null;values=null;}};
}
});
})();
const scores=Object.freeze({
add:(score,settings)=>{settings=settings||{};score=Number(score);if(!Number.isFinite(score))return Promise.reject(problem("name"));return wire.call("POST","scores",{board:keyName(settings.board||"main"),token:scoreToken(),name:String(settings.name||"").trim().slice(0,limits.nameCharacters),score,lowest:!!settings.lowest,limit:settings.limit});},
top:(settings)=>{settings=settings||{};return wire.call("GET","scores",{board:keyName(settings.board||"main"),token:scoreToken(),lowest:settings.lowest?1:null,limit:settings.limit||10});}
});
const sendAnswer=async(fields,settings)=>{
if(!fields||typeof fields!=="object"||Array.isArray(fields))throw new TypeError("Give sendAnswer an object with one entry for each question.");
const form=keyName(settings&&settings.form||"main");
fields=plain(fields,${ANSWER_TEXT_LIMIT});
if(!Object.keys(fields).length)throw problem("name");
await wire.call("POST","answers",practice?{form,fields}:{form,sealed:await seal(fields)});
return true;
};
const godot=(()=>{
let tell=()=>{},room=null,stopShared=null,visit=0;
const emit=(event)=>tell(JSON.stringify(event));
const describe=()=>({code:room.code,link:room.link,me:room.me&&room.me.id,isHost:room.isHost,players:room.players,state:room.state});
const leaveRoom=()=>{visit+=1;if(room)room.leave();room=null;};
const actions={
join:async(ask)=>{
leaveRoom();
const started=visit,current=await joinRoom(ask);
if(started!==visit){current.leave();throw problem("replaced");}
room=current;
const own=(run)=>(...values)=>{if(room===current)run(...values);};
room.on("players",own(()=>emit(Object.assign({event:"room"},describe()))));
room.on("state",own((key,value)=>emit({event:"state",key,value})));
room.on("player",own((player)=>emit({event:"player",id:player.id,data:player.data})));
room.on("message",own((data,from)=>emit({event:"message",data,from:from&&from.id})));
room.on("connection",own((connected)=>emit({event:"connection",connected})));
room.on("closed",own((reason)=>{room=null;emit({event:"closed",reason});}));
return describe();
},
leave:async()=>{leaveRoom();return true;},
set:async(ask)=>{room.set(ask.key,ask.value);return true;},
me:async(ask)=>{room.setMe(ask.value);return true;},
send:async(ask)=>{room.send(ask.data,ask.to);return true;},
invite:async()=>room.invite(),
score:(ask)=>scores.add(ask.score,ask),
top:(ask)=>scores.top(ask),
answer:(ask)=>sendAnswer(ask.fields,ask),
sharedSet:(ask)=>shared.set(ask.key,ask.value),
sharedAdd:(ask)=>shared.add(ask.key,ask.amount),
sharedRemove:(ask)=>shared.remove(ask.key),
sharedWatch:async()=>{if(!stopShared)stopShared=shared.on((values)=>emit({event:"shared",values}));return true;}
};
return Object.freeze({
invitedRoom:invited||"",
listen:(run)=>{tell=run;},
ask:(text)=>{
const ask=JSON.parse(String(text)),action=Object.hasOwn(actions,ask.do)?actions[ask.do]:null;
if(!action)throw new Error("openbotGodot has no action with the name "+ask.do+".");
const answer=(result)=>{if(ask.id!==undefined)emit(Object.assign({event:"reply",id:ask.id},result));};
Promise.resolve().then(()=>{if(!room&&["set","me","send","invite"].includes(ask.do))throw problem("missing");return action(ask);}).then((result)=>answer({ok:true,result}),(error)=>answer({ok:false,reason:error&&error.reason||String(error)}));
}
});
})();
const define=(name,value)=>{try{Object.defineProperty(window,name,{configurable:true,writable:true,value});}catch{}};
define("openbot",Object.freeze({invitedRoom:invited,practice:!!practice,joinRoom,sendAnswer,shared,scores}));
define("openbotGodot",godot);
`;

const PRACTICE_QR = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h21v21H0z"/><path d="M1 1h7v7H1zm12 0h7v7h-7zM1 13h7v7H1zm9-12h2v2h-2zm0 4h2v3h-2zm-9 5h3v2H1zm5 0h2v1H6zm4 0h3v3h-3zm5-1h2v2h-2zm3 1h2v3h-2zm-3 3h2v2h-2zm-5 2h2v4h-2zm4 2h3v3h-3zm4-1h2v4h-2z"/><path fill="#fff" d="M2 2h5v5H2zm12 0h5v5h-5zM2 14h5v5H2z"/><path d="M3 3h3v3H3zm12 0h3v3h-3zM3 15h3v3H3z"/></svg>')}`;

const CLIENT = `((options)=>{
const limits=${JSON.stringify(LIVE_LIMITS)},closeCodes=${JSON.stringify(LIVE_CLOSE)};
const base=${JSON.stringify(LIVE_APP_PATH)},roomParameter=${JSON.stringify(LIVE_ROOM_PARAMETER)},practiceKey=${JSON.stringify(LIVE_PRACTICE_KEY)};
const practice=options.practice,practiceQr=${JSON.stringify(PRACTICE_QR)};
const messages={offline:"There is no connection.",full:"There is no more room.",limit:"This app is used too much now.",missing:"There is no room with this code.",large:"This is too large.",name:"This value is not valid.",failed:"This did not work."};
const problem=(reason)=>Object.assign(new Error(messages[reason]||messages.failed),{reason});
const hex=(bytes)=>[...crypto.getRandomValues(new Uint8Array(bytes))].map((byte)=>byte.toString(16).padStart(2,"0")).join("");
const newCode=()=>[...crypto.getRandomValues(new Uint8Array(4))].map((byte)=>"BCDFGHJKLMNPQRSTVWXZ"[byte%20]).join("");
const cleanCode=(value)=>{const code=String(value||"").trim().toUpperCase();return /^[A-Z0-9]{3,12}$/.test(code)?code:null;};
${PRACTICE_SERVER}${HOSTED_WIRE}${LIVE_API}
})`;

export const LIVE_PRACTICE_CLIENT = CLIENT;

export function hostedLiveClient(publicKey: string): string {
  return `${CLIENT}(${JSON.stringify({ publicKey })});`;
}
