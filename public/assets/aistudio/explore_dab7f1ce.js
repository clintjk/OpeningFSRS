// Explore: play any moves and see which of your lines you're in
let explore=false,index=new Map(),arrows=[];
const fen4=g=>g.fen().split(' ').slice(0,4).join(' ');
function startExplore(){
 clearTimeout(timer);explore=true;busy=false;index=new Map();
 const chosen=OPEN[+choice];[chosen].forEach(o=>build(o).lines.forEach(l=>{const g=new Chess();for(let i=0;i<=l.moves.length;i++){
  const k=fen4(g);if(!index.has(k))index.set(k,[]);index.get(k).push({o,name:l.name,next:l.moves[i]});if(l.moves[i])g.move(l.moves[i])}}));
 line={o:{id:'x',name:'',side:chosen.side},name:'',moves:[],cards:[]};game=new Chess();ply=0;selected=hinted=view=null;arrowOn=false;flipped=false;
 show();identify();
}
function identify(){
 const g=new Chess(),past=game.history().slice(0,view===null?undefined:view);let found=null,at=0;
 past.forEach((m,i)=>{g.move(m);if(index.has(fen4(g))){found=index.get(fen4(g));at=i+1}});
 arrows=[];const rows=[];
 if(!past.length)say('');
 else if(!found)say('That move isn’t in this opening’s lines.');
 else{
  const current=at===past.length,turn=g.turn();
  say(current?'':`Out of your lines. The last match was after ${past.slice(0,at).join(' ')}.`);
  new Set(found.map(f=>f.o)).forEach(o=>{
   const mine=found.filter(f=>f.o===o),names=[...new Set(mine.map(f=>f.name))],next=[...new Set(mine.map(f=>f.next).filter(Boolean))];
   const yours=o.side===(current?turn:(at%2?'b':'w'));
   const text=!next.length?'End of your prepared line.':!current?`There, your lines ${yours?'played':'expected'} ${next.join(' or ')}.`:yours?`Play ${next.join(' or ')}.`:`Waiting for your opponent. Prepared for ${next.join(', ')}.`;
   if(current&&yours)next.forEach(n=>arrows.push(new Chess(g.fen()).move(n)));
   const box=el('div',{className:'item'});
   box.append(el('b',{textContent:`${o.name} (you’re ${o.side==='w'?'White':'Black'})`}),el('p',{textContent:`${names.length>3?names.length+' variations still possible':names.join(' / ')}. ${text}`}));rows.push(box);
  });
 }
 $('info').replaceChildren(...rows);draw();judge(!arrows.length&&past.length>0);
}
function exploreMove(square){
 if(view!==null){while(game.history().length>view)game.undo();view=null}
 const p=game.get(square);
 if(p&&p.color===game.turn()){selected=square;draw();return}
 if(!selected)return;
 const m=game.move({from:selected,to:square,promotion:'q'});selected=null;
 if(m){sound(520);identify()}else draw();
}
$('sub').onclick=e=>{const v=e.target.dataset.v;if(!v)return;if(v==='explore')startExplore();else{explore=false;show();load();start()}};
$('restart').onclick=()=>explore?startExplore():!queue&&start(line);
// Eval bar: follows the position on screen
async function judge(showBest){
 const g=new Chess();game.history().slice(0,view===null?undefined:view).forEach(m=>g.move(m));const fen=g.fen();judge.fen=fen;
 $('eval').classList.toggle('flip',flipped);
 if(!data.settings.eval)return;
 try{
  await startEngine();if(judge.fen!==fen)return;
  const{cp,best}=await evaluate(fen);if(judge.fen!==fen||!explore)return;
  const raw=g.turn()==='w'?cp:-cp,mate=Math.abs(raw)>=10000,white=raw;
  $('eval').firstChild.style.height=100*chance(white)+'%';
  setScore(mate?'M':Math.abs(white/100).toFixed(1),white>=0);
  const m=showBest&&best&&new Chess(fen).move({from:best.slice(0,2),to:best.slice(2,4),promotion:best[4]});
  if(m){arrows=[m];arrow()}
 }catch(e){setScore('–',true)}
}
// The score sits at the end of whichever side is ahead
function setScore(text,whiteAhead){
 const b=$('eval').lastChild;b.textContent=text;
 const bottom=whiteAhead!==flipped;b.className=(whiteAhead?'w':'k')+(bottom?' low':'');
}
