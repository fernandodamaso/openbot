import { livePauseText } from "@openbot/i18n/live-app";
import { PAUSE_PICTURE } from "./live-pause-picture";

const STYLE = `
:host{all:initial}
dialog{--card:#fff;--text:#1c1c1e;--quiet:#6b6b70;--tint:#f5f0fa;--button:#1c1c1e;--on-button:#fff;--ring:#8f5fc4;
box-sizing:border-box;width:min(360px,calc(100vw - 32px));max-height:calc(100dvh - 32px);margin:auto;padding:28px 24px 24px;overflow:auto;border:0;border-radius:32px;background:var(--card);color:var(--text);box-shadow:0 24px 70px #0005;
font:400 16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;text-align:center;-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none;cursor:default}
dialog:focus{outline:none}
dialog::backdrop{background:#0b0910a6;-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
@media (prefers-color-scheme:dark){dialog{--card:#212121;--text:#f4f4f5;--quiet:#a9a9b0;--tint:#2d2833;--button:#f4f4f5;--on-button:#1c1c1e;--ring:#d6adf2;box-shadow:0 0 0 1px #ffffff14,0 24px 70px #000a}}
.pet{position:relative;width:128px;height:128px;margin:0 auto 14px}
.pet .face,.pet img,.pet svg{position:absolute;inset:0;width:100%;height:100%}
.pet .face{transform-origin:50% 92%}
.pet b{position:absolute;left:96%;top:8%;color:var(--ring);font:700 22px/1 ui-rounded,"SF Pro Rounded",system-ui,sans-serif;opacity:0}
.pet b:nth-of-type(1){opacity:.9}
.pet b:nth-of-type(2){left:109%;top:-7%;font-size:16px;opacity:.6}
h1{margin:0;font-size:23px;line-height:1.2;font-weight:700;letter-spacing:-.02em;text-wrap:balance}
p{margin:8px 0 0;color:var(--quiet);font-size:15px;text-wrap:balance}
.time{margin:20px 0 0;padding:14px 16px 15px;border-radius:20px;background:var(--tint)}
.time span{display:block;color:var(--quiet);font-size:13px}
.time strong{display:block;margin:2px 0;font-size:30px;line-height:1.15;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.note{margin-top:16px;font-size:13px}
button{all:unset;box-sizing:border-box;display:block;width:100%;margin-top:18px;padding:14px 20px;border-radius:999px;background:var(--button);color:var(--on-button);font-size:16px;font-weight:600;text-align:center;cursor:pointer;transition:transform .12s ease-out}
button:active{transform:scale(.98)}
button:focus-visible{outline:3px solid var(--ring);outline-offset:3px}
@media (max-height:600px){dialog{padding:20px 22px}.pet{width:88px;height:88px;margin-bottom:8px}.time{margin-top:12px;padding:10px 14px}.note{margin-top:10px}button{margin-top:12px;padding:12px 20px}}
@media (max-height:520px) and (min-width:560px){dialog{width:min(620px,calc(100vw - 32px))}dialog[open]{display:grid;grid-template-columns:1fr 1fr;gap:24px;align-items:center}.pet{width:112px;height:112px}.time{margin-top:0}}
@media (prefers-reduced-motion:no-preference){
dialog{animation:rise .32s cubic-bezier(.2,.9,.3,1.1)}
dialog::backdrop{animation:dim .2s ease-out}
.pet .face{animation:breathe 3.6s ease-in-out infinite}
.pet b{animation:doze 3.6s ease-in-out infinite}
.pet b:nth-of-type(2){animation-delay:.7s}
}
@keyframes rise{from{opacity:0;transform:translateY(16px) scale(.96)}}
@keyframes dim{from{opacity:0}}
@keyframes breathe{50%{transform:scale(1.025,.965)}}
@keyframes doze{0%{opacity:0;transform:translate(-8px,10px) scale(.6)}35%{opacity:.9}100%{opacity:0;transform:translate(8px,-16px) rotate(12deg)}}
`;

const SCREEN = `
const element=(name,className,...inside)=>{const made=document.createElement(name);if(className)made.className=className;made.append(...inside);return made;};
const languageOf=(tag)=>tag.split("-")[0].toLowerCase();
const spoken=(navigator.languages||[navigator.language]).find((tag)=>languageOf(tag)===languageOf(text.locale))||text.locale;
const dayStart=(time)=>{const day=new Date(time);day.setHours(0,0,0,0);return day.getTime();};
const describe=(opensAt)=>{
const left=opensAt-Date.now(),days=Math.round((dayStart(opensAt)-dayStart(Date.now()))/86400000);
const relative=new Intl.RelativeTimeFormat(spoken,{numeric:"auto"});
if(days>1)return [new Intl.DateTimeFormat(spoken,{day:"numeric",month:"long"}).format(opensAt),relative.format(days,"day")];
const minutes=Math.max(1,Math.ceil(left/60000));
const wait=minutes<60?relative.format(minutes,"minute"):relative.format(Math.round(minutes/60),"hour");
return [new Intl.DateTimeFormat(spoken,{hour:"numeric",minute:"2-digit"}).format(opensAt),relative.format(days,"day")+" · "+wait];
};
let close=()=>{};
export const show=(opensAt)=>{
close();
const host=document.createElement("openbot-pause"),root=host.attachShadow({mode:"open"});
const dialog=element("dialog"),face=element("div","face"),picture=element("img"),pet=element("div","pet",face,element("b","","z"),element("b","","z"));
picture.src=image;picture.alt="";face.append(picture);
face.insertAdjacentHTML("beforeend",'<svg viewBox="0 0 100 100" fill="none" stroke="#fff6e6" stroke-width="4.4" stroke-linecap="round"><path d="M29.5 49q6 5.6 12 0M58.5 49q6 5.6 12 0"/></svg>');
pet.setAttribute("aria-hidden","true");
const title=element("h1","",text.title),body=element("p","",text.body),big=element("strong"),small=element("span"),button=element("button","",text.close);
title.id="title";body.id="body";button.type="button";
dialog.lang=text.locale;dialog.dir=text.direction;dialog.tabIndex=-1;
dialog.setAttribute("aria-labelledby","title");dialog.setAttribute("aria-describedby","body");
dialog.append(element("div","",pet,title,body),element("div","",element("div","time",element("span","",text.opens),big,small),element("p","note",text.note),button));
root.append(element("style","",style),dialog);
const update=()=>{if(opensAt<=Date.now())return close();const words=describe(opensAt);if(big.textContent!==words[0])big.textContent=words[0];if(small.textContent!==words[1])small.textContent=words[1];};
const clock=setInterval(update,15000);
close=()=>{close=()=>{};clearInterval(clock);if(dialog.open)dialog.close();host.remove();};
for(const name of ["keydown","keyup","keypress","pointerdown","pointerup","mousedown","mouseup","click","touchstart","touchend","wheel"])host.addEventListener(name,(event)=>event.stopPropagation(),{passive:true});
button.addEventListener("click",()=>close());
dialog.addEventListener("close",()=>close());
document.documentElement.append(host);
if(document.pointerLockElement)document.exitPointerLock();
update();
if(!host.isConnected)return;
dialog.showModal();dialog.focus();
};
`;

export function livePauseScript(request: Request): Response {
  const language = request.headers.get("Accept-Language")?.split(/[,;]/u, 1)[0]?.trim() || "en";
  const script = `const text=${JSON.stringify(livePauseText(language))},style=${JSON.stringify(STYLE)},image=${JSON.stringify(PAUSE_PICTURE)};${SCREEN}`;
  return new Response(script, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      Vary: "Accept-Language",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
