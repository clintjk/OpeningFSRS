// Storage
const KEY='caro1',$=id=>document.getElementById(id);
let data={};try{data=JSON.parse(localStorage.getItem(KEY))||{}}catch(e){}
data.c=data.c||{};data.settings={theme:'',board:'blue',coords:true,eval:true,retention:.9,...data.settings};data.lines=data.lines||{caro:data.own||[],london:data.ownW||[]};data.custom=data.custom||[];data.off=data.off||[];data.offR=data.offR||[];data.hidden=data.hidden||{};data.names=data.names||{};data.mist=data.mist||{};data.done=data.done||{};
Object.keys(data.c).forEach(k=>{if(!k.includes('|')){data.c[(k.includes(' b ')?'caro|':'london|')+k]=data.c[k];delete data.c[k]}});
data.custom.forEach(o=>OPEN.push({...o,lines:[]}));
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(data))}catch(e){}};

// Model
const keyOf=(o,g)=>o.id+'|'+g.fen().split(' ').slice(0,4).join(' ');
const clean=t=>t.replace(/\d+\./g,'').trim().replace(/\s+/g,' ');
const built=new Map();
function build(o){
 const k=o.id+JSON.stringify([data.lines[o.id],data.hidden[o.id]]);
 if(!built.has(k))built.set(k,compile(o));return built.get(k);
}
function compile(o){
 const lines=[],answers={},me=o.side==='w'?0:1;
 o.lines.filter(x=>!(data.hidden[o.id]||[]).includes(x[2])).concat((data.lines[o.id]||[]).map(m=>[data.names[m]||'Your line',5,m])).forEach(([name,weight,text])=>{
  const g=new Chess(),moves=text.split(' '),found={};
  for(let i=0;i<moves.length;i++){
   const k=keyOf(o,g),m=g.move(moves[i]);if(!m)return;
   if(i%2===me){if((answers[k]||found[k]||m.san)!==m.san)return;found[k]=m.san}
  }
  Object.assign(answers,found);lines.push({o,name,weight,moves,answers,cards:Object.keys(found)});
 });
 return{o,lines,answers};
}
const due=k=>!data.c[k]||data.c[k].due<=Date.now();
const learned=ks=>ks.filter(k=>data.c[k]&&data.c[k].ok).length;
let scheduler;
const newCard=()=>({...FSRS.createEmptyCard(),due:Date.now(),ok:false});
function migrate(){
 scheduler=FSRS.fsrs({request_retention:data.settings.retention,enable_fuzz:true});
 Object.entries(data.c).forEach(([k,c])=>{if(c.state!==undefined)return;
  const days=[0,1,3,7,16,35][Math.min(c.n,5)];
  data.c[k]=c.n?{...newCard(),state:2,reps:c.n,stability:days,difficulty:5,scheduled_days:days,due:c.due,last_review:c.due-days*864e5,ok:true}:{...newCard(),due:c.due}});
 save();
}
// Rating follows the answer: 3 (Good) if recalled, 1 (Again) if missed
function rate(k,grade){
 const next=scheduler.next(data.c[k]||newCard(),new Date(),grade).card;
 data.c[k]={...next,due:+next.due,last_review:+next.last_review,ok:grade>1};
}

