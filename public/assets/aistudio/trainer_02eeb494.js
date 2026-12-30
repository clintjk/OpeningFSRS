// Session
let mode='learn',running=false,editing=null,queue=null,view=null,flipped=false,dragFrom=null,audio,choice='',decks=[],line,game,ply,selected,hinted,arrowOn,tries,taught,busy,timer,armed;
const mix=()=>mode==='mix'||mode==='review',side=()=>line.o.side;
const myTurn=()=>ply<=line.moves.length&&ply<line.moves.length&&(ply%2===0)===(side()==='w');
const expected=()=>line.answers[keyOf(line.o,game)];
const say=t=>$('msg').textContent=t;
const off=()=>mode==='review'?data.offR:data.off;
function load(){decks=(mix()?OPEN.filter(o=>!off().includes(o.id)):[OPEN[+choice]]).map(build)}
function start(pick){
 clearTimeout(timer);
 const score=l=>l.weight*(.1+l.cards.filter(due).length)*Math.random();
 if(!pick&&!decks.some(d=>d.lines.length)){mode='settings';show();$('note').textContent='No lines to practise here. Add or restore one.';return}
 line=pick||decks.flatMap(d=>d.lines).map(l=>[score(l),l]).sort((a,b)=>b[0]-a[0])[0][1];
 queue=null;game=new Chess();ply=0;selected=view=null;taught=false;progress();step();
}
function step(){
 busy=arrowOn=false;hinted=view=null;tries=0;
 const label=`${line.o.name}, ${line.name}`;
 if(ply>=line.moves.length){
  say(taught?`${label}: now play it again without arrows.`:`Line complete: ${label}.`);
  $('next').textContent=taught?'Try from memory':'Next line';draw();return;
 }
 $('next').textContent='Next line';
 if(!myTurn()){busy=true;draw();timer=setTimeout(()=>{game.move(line.moves[ply++]);step()},120);return}
 const card=data.c[keyOf(line.o,game)],last=game.history().pop();
 if(!card)arrowOn=taught=true;
 const prompt=!card||!card.reps&&card.state===0&&arrowOn?`New move: follow the arrow (${expected()}).`:card.state!==2?'Your move. Press Show a hint if you’re stuck.':'Your move.';
 say(`${label}. ${last?`They played ${last}. `:''}${prompt}`);draw();
}
function miss(prefix=''){
 const k=keyOf(line.o,game);
 if(++tries===1){if(data.c[k])rate(k,1);else data.c[k]=newCard();save()}
 if(tries>1)arrowOn=true;
 if(arrowOn){hinted=null;say(`${prefix}Follow the arrow: ${expected()}.`)}
 else{hinted=new Chess(game.fen()).move(expected()).from;say(`${prefix}Hint: move the highlighted piece.`)}
 progress();draw();
}
function sound(freq,length=.08){
 if(data.mute||!window.AudioContext)return;
 audio=audio||new AudioContext();const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime;
 o.frequency.value=freq;g.gain.setValueAtTime(.12,t);g.gain.exponentialRampToValueAtTime(.001,t+length);
 o.connect(g).connect(audio.destination);o.start(t);o.stop(t+length);
}
function tap(square){
 if(explore){exploreMove(square);return}
 if(busy||view!==null||!myTurn())return;
 const p=game.get(square);
 if(p&&p.color===side()){selected=square;draw();return}
 if(!selected)return;
 const k=keyOf(line.o,game),want=expected(),m=game.move({from:selected,to:square,promotion:'q'});
 selected=null;
 if(!m){draw();return}
 if(m.san!==want){
  game.undo();miss(`Not ${m.san}. `);sound(150,.25);
  $('board').classList.remove('x');void $('board').offsetWidth;$('board').classList.add('x');return;
 }
 // Seeing a move with the arrow is teaching, not a test, so it isn't rated
 if(!data.c[k])data.c[k]=newCard();else if(!arrowOn&&!tries&&due(k))rate(k,3);
 save();ply++;sound(520);
 if(queue){if(tries)queue.push(queue[0]);queue.shift();busy=true;progress();draw();say('Correct.');timer=setTimeout(nextDue,700);return}
 progress();step();
}

// Due-only review: jump straight to each position that needs it
function dueItems(list=decks){
 const seen=new Set(),items=[];
 list.forEach(d=>d.lines.forEach(l=>{
  l.cards.forEach((k,n)=>{if(data.c[k]&&due(k)&&!seen.has(k)){seen.add(k);items.push({l,i:2*n+(l.o.side==='w'?0:1),k})}});
 }));
 return items.sort((a,b)=>data.c[a.k].due-data.c[b.k].due);
}
function nextDue(){
 clearTimeout(timer);
 if(!queue.length){queue=null;busy=true;progress();say('Review finished. Nothing else is due right now.');return}
 line=queue[0].l;game=new Chess();line.moves.slice(0,queue[0].i).forEach(m=>game.move(m));
 ply=queue[0].i;selected=null;taught=false;step();progress();say(`Review, ${queue.length} left. ${line.o.name}, ${line.name}. Your move.`);
}

// View
const el=(tag,props={})=>Object.assign(document.createElement(tag),props);
function draw(){
 const black=(side()==='b')!==flipped,shown=new Chess();
 const past=game.history();past.slice(0,view===null?past.length:view).forEach(m=>shown.move(m));
 const board=view===null?game:shown,last=board.history({verbose:true}).pop();
 const dots=selected?game.moves({square:selected,verbose:true}).map(m=>m.to):[];
 $('board').replaceChildren(...[...Array(64)].map((_,n)=>{
  const x=n%8,y=n>>3,f=black?7-x:x,r=black?y+1:8-y,sq='abcdefgh'[f]+r,p=board.get(sq);
  const b=el('button',{className:[(f+r)%2?'d':'',sq===selected||sq===hinted?'s':'',last&&(last.from===sq||last.to===sq)?'l':'',dots.includes(sq)?'m':''].join(' ').trim(),onclick:e=>{if(!e.detail)tap(sq)}});
  b.dataset.sq=sq;if(n%8===0)b.dataset.r=r;if(n>55)b.dataset.f=sq[0];b.ariaLabel=sq+(p?` ${p.color==='w'?'white':'black'} ${p.type}`:'');
  if(p)b.append(el('img',{src:PIECES[p.color+p.type],alt:''}));
  return b;
 }));
 const at=view===null?past.length:view;
 $('moves').replaceChildren(...past.map((m,i)=>el(i===at-1?'b':'span',{textContent:`${i%2?'':i/2+1+'. '}${m} `})));
 arrow();
}
function arrow(){
 const list=explore?arrows:arrowOn&&view===null&&myTurn()?[new Chess(game.fen()).move(expected())]:[];
 const at=s=>{const f=s.charCodeAt(0)-97,r=+s[1];return (side()==='b')!==flipped?[7.5-f,r-.5]:[f+.5,8.5-r]};
 $('arrow').innerHTML=list.map(m=>{
  const[a,b]=at(m.from),[c,d]=at(m.to),angle=Math.atan2(d-b,c-a),point=(len,turn)=>`${c-len*Math.cos(angle+turn)},${d-len*Math.sin(angle+turn)}`;
  return `<g opacity=".8" fill="#1f9d63"><line x1="${a}" y1="${b}" x2="${c-.3*Math.cos(angle)}" y2="${d-.3*Math.sin(angle)}" stroke="#1f9d63" stroke-width=".17" stroke-linecap="round"/><polygon points="${c},${d} ${point(.45,.55)} ${point(.45,-.55)}"/></g>`}).join('');
}
const tone=q=>q<34?'#e5484d':q<67?'#e8920c':q<100?'#4655d4':'#2f9e68';
const pctOf=ks=>Math.round(100*learned(ks)/(ks.length||1));
function meter(q){const m=el('progress',{max:100,value:q});m.style.setProperty('--p',tone(q));return m}
function badge(){const n=dueItems(OPEN.map(build)).length;$('review').classList.toggle('due',n>0);$('review').title=n?'Reviews due':''}
function progress(){
 badge();const all=decks.flatMap(d=>Object.keys(d.answers)),pct=pctOf(all);
 $('bar').value=pct;$('bar').style.setProperty('--p',tone(pct));$('stat').textContent=`${pct}% complete: ${learned(all)} of ${all.length} positions learned.`;
 $('map').replaceChildren(...decks.flatMap(d=>{
  const rows=d.lines.map(l=>{
   const own=l.cards.filter(k=>d.lines.length<3||d.lines.filter(x=>x.cards.includes(k)).length<=d.lines.length/2),q=pctOf(own.length?own:l.cards),row=el('button',{className:'row',onclick:()=>{if(queue||mode==='review')return;start(l);$('play').scrollIntoView()}});
   row.append(el('span',{textContent:q+'%'}),l.name,meter(q));return row;
  });
  const common=Object.keys(d.answers).filter(k=>d.lines.length>2&&d.lines.filter(x=>x.cards.includes(k)).length>d.lines.length/2);
  if(common.length){const q=pctOf(common),row=el('div',{className:'row'});row.append(el('span',{textContent:q+'%'}),'Shared opening moves',meter(q));rows.unshift(row)}
  return mix()?[el('h2',{textContent:d.o.name}),...rows]:rows;
 }));
}

// Controls
function show(){
 const none=mode==='learn'&&choice==='';
 const set=mode==='settings',setup=mix()&&!running;
 $('tabs').hidden=set;$('settings').hidden=!set;$('setup').hidden=set||!setup;$('layout').hidden=set||setup||none;
  $('chooser').hidden=!none;if(none)chooser();
 $('sub').hidden=mode!=='learn'||none;if(!explore)$('info').replaceChildren();$('sub').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',(b.dataset.v==='explore')===explore));
 $('pick').hidden=mode!=='learn'||none;$('side-panel').hidden=explore;
 $('eval').classList.toggle('off',!explore||!data.settings.eval);$('restart').style.visibility=queue||mode==='review'?'hidden':'';
 $('hint').hidden=explore;$('next').hidden=explore||mode==='review';$('end').hidden=!mix();
 $('menu').textContent=set?'✕':'☰';$('menu').ariaLabel=set?'Close settings':'Settings';
 document.querySelectorAll('#tabs button').forEach(b=>b.setAttribute('aria-current',b.dataset.m===mode));
 if(setup)picker();
if(set)manager();badge();
}
function chooser(){
 $('cards').replaceChildren(...OPEN.map((o,i)=>{
  const d=build(o),q=pctOf(Object.keys(d.answers)),b=el('button',{className:'card',onclick:()=>{choice=String(i);$('pick').value=choice;go('learn')}});
  b.append(el('b',{textContent:o.name}),el('small',{textContent:`Play ${o.side==='w'?'White':'Black'} · ${d.lines.length} variations · ${q}% learned`}),meter(q));return b;
 }));
}
function go(m){clearTimeout(timer);queue=null;busy=false;mode=m;running=false;editing=null;armed=null;$('note').textContent='';say('');
 explore=m==='learn'&&choice!=='';if(explore)startExplore();else show()}
function picker(){
 const review=mode==='review';
 const counts=OPEN.map(o=>{const d=build(o);return{o,n:dueItems([d]).length,q:pctOf(Object.keys(d.answers))}});
 $('sinfo').textContent=review?'Choose which openings to review.':'Choose which openings to mix.';
 $('chosen').replaceChildren(...counts.map(({o,n,q})=>{
  const label=el('label'),box=el('input',{type:'checkbox',checked:!off().includes(o.id)});
  box.onchange=()=>{const k=mode==='review'?'offR':'off';data[k]=box.checked?data[k].filter(id=>id!==o.id):[...data[k],o.id];save();picker()};
  label.append(box,o.name,el('small',{textContent:review?`${n} due`:`${q}%`}),meter(q));return label;
 }));
 const total=counts.filter(c=>!off().includes(c.o.id)).reduce((a,c)=>a+(review?c.n:1),0);
 $('go').disabled=!total;$('go').textContent=review?`Start review (${total})`:'Start mixed practice';
}
$('go').onclick=()=>{running=true;show();load();if(mode==='review'){queue=dueItems();nextDue()}else start()};
function manager(){
 const o=OPEN[+choice],hidden=data.hidden[o.id]||[],mine=data.lines[o.id]||[];
 const items=o.lines.map(x=>({name:x[0],text:x[2],gone:hidden.includes(x[2])})).concat(mine.map((t,i)=>({name:data.names[t]||'Your line',text:t,i})));
 $('remove').hidden=!o.id.startsWith('u');$('remove').textContent='Delete opening';$('reset').textContent='Reset progress';
 $('list').replaceChildren(...items.map(it=>{
  const box=el('div',{className:'item'}),btn=(text,onclick,cls='')=>el('button',{textContent:text,onclick,className:'act '+cls});
  box.append(el('b',{textContent:it.name+(it.gone?' (removed)':'')}));
  if(editing===it.text){
   const t=el('textarea',{value:it.text,rows:3});t.setAttribute('aria-label','Edit line');
   box.append(t,btn('Save',()=>change(it,clean(t.value)),'go'),btn('Cancel',()=>{editing=null;manager()}));
  }else{
   box.append(el('p',{textContent:it.text}));
   if(it.gone)box.append(btn('Restore',()=>{data.hidden[o.id]=hidden.filter(t=>t!==it.text);save();manager()},'go'));
   else box.append(btn('Edit',()=>{editing=it.text;manager()}),btn('Remove',()=>{
    if(it.i===undefined)data.hidden[o.id]=[...hidden,it.text];
    else if(confirmTap('line'+it.i))mine.splice(it.i,1);else{box.lastChild.textContent='Press again to delete';return}
    save();manager()},'bad'));
  }
  return box;
 }));
}
function confirmTap(k){if(armed===k){armed=null;return true}armed=k;return false}
function change(it,text){
 const o=OPEN[+choice],before=JSON.stringify([data.lines,data.hidden]);
 if(it.i===undefined)data.hidden[o.id]=[...(data.hidden[o.id]||[]),it.text];else data.lines[o.id].splice(it.i,1);
 if(text!==it.text&&!addLine(o,text)){[data.lines,data.hidden]=JSON.parse(before);$('note').textContent='Not saved. Check the notation, or whether it conflicts with another line.';return}
 if(text===it.text)[data.lines,data.hidden]=JSON.parse(before);
 if(it.name!=='Your line')data.names[text]=it.name;editing=null;save();$('note').textContent='Line saved.';manager();
}
function fill(){queueMicrotask(()=>{$('linepick').innerHTML=$('pick').innerHTML;$('linepick').options[0].remove();$('linepick').value=choice||'0'});$('pick').replaceChildren(Object.assign(new Option('Choose an opening',''),{disabled:true}),...OPEN.map((o,i)=>new Option(`${o.name} (${o.side==='w'?'White':'Black'})`,i)));$('pick').value=choice}
function choose(v){choice=String(v);$('pick').value=choice;editing=null;armed=null;$('note').textContent='';if(mode==='settings')manager();else{load();if(explore)startExplore();else{show();start()}}}
function addLine(o,text){
 const list=data.lines[o.id]=data.lines[o.id]||[],before=build(o).lines.length;
 list.push(text);if(text&&build(o).lines.length>before)return true;
 list.pop();return false;
}
$('tabs').onclick=e=>{const m=e.target.dataset.m;if(m)go(m)};
$('end').onclick=()=>go(mode);
$('pick').onchange=e=>choose(e.target.value);
$('next').onclick=()=>start(taught&&ply>=line.moves.length?line:null);
$('hint').onclick=()=>{if(!busy&&myTurn())miss()};
$('add').onclick=()=>{
 const ok=addLine(OPEN[+choice],clean($('own').value));if(ok){save();$('own').value='';manager()}
 $('note').textContent=ok?'Line added.':'Line not added. Check the notation, or whether it conflicts with another line.';
};
$('make').onclick=()=>{
 const name=$('name').value.trim(),rows=$('rows').value.split('\n').map(clean).filter(Boolean);
 if(!name||!rows.length){$('note').textContent='Give the opening a name and at least one line.';return}
 const o={id:'u'+Date.now(),name,side:$('side').value,lines:[]},bad=rows.filter(r=>!addLine(o,r)).length;
 if(bad===rows.length){delete data.lines[o.id];$('note').textContent='No line could be read. Check the notation.';return}
 OPEN.push(o);data.custom.push({id:o.id,name,side:o.side});save();fill();choose(OPEN.length-1);
 $('note').textContent=`Added ${name}.`+(bad?` ${bad} line(s) couldn’t be read.`:'');
};
$('reset').onclick=e=>{
 if(!confirmTap('reset')){e.target.textContent='Press again to erase';return}
 Object.keys(data.c).forEach(k=>{if(k.startsWith(OPEN[+choice].id+'|'))delete data.c[k]});save();manager();badge();
};
$('remove').onclick=e=>{
 if(!confirmTap('remove')){e.target.textContent='Press again to delete';return}
 const id=OPEN[+choice].id;OPEN.splice(+choice,1);data.custom=data.custom.filter(o=>o.id!==id);delete data.lines[id];
 Object.keys(data.c).forEach(k=>{if(k.startsWith(id+'|'))delete data.c[k]});save();choice='0';fill();manager();
};
function browse(step){
 const n=game.history().length,at=Math.max(0,Math.min(n,(view===null?n:view)+step));
 view=at===n?null:at;selected=null;draw();
}
const afterBrowse=()=>{if(explore)setTimeout(identify)};
$('back').addEventListener('click',afterBrowse);$('fwd').addEventListener('click',afterBrowse);
$('back').onclick=()=>browse(-1);$('fwd').onclick=()=>browse(1);
$('flip').onclick=()=>{flipped=!flipped;draw()};
const muteLabel=()=>{const m=$('mute');m.setAttribute('aria-pressed',!!data.mute);m.title=data.mute?'Turn sound on':'Turn sound off';m.ariaLabel=m.title};
$('mute').onclick=()=>{data.mute=!data.mute;save();muteLabel()};
let ghost;
const drop=()=>{ghost?.remove();ghost=dragFrom=null};
$('board').onpointerdown=e=>{
 const sq=e.target.closest('[data-sq]')?.dataset.sq;if(!sq||e.button)return;
 const p=game.get(sq),own=explore?!!p&&p.color===game.turn():view===null&&!busy&&myTurn()&&p&&p.color===side();
 tap(sq);if(!own)return;
 dragFrom=sq;ghost=el('img',{id:'ghost',src:PIECES[p.color+p.type],alt:''});ghost.hidden=true;document.body.append(ghost);
};
addEventListener('pointermove',e=>{if(ghost){ghost.hidden=false;ghost.style.left=e.clientX+'px';ghost.style.top=e.clientY+'px'}});
addEventListener('pointerup',e=>{
 if(!dragFrom)return;const sq=document.elementFromPoint(e.clientX,e.clientY)?.closest('#board [data-sq]')?.dataset.sq,from=dragFrom;drop();
 if(sq&&sq!==from)tap(sq);
});
addEventListener('pointercancel',drop);
