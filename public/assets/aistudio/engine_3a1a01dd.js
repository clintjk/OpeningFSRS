// Stockfish 19 lite in a web worker
let engine,starting,cache={},chain=Promise.resolve();
function startEngine(){
 return starting||=new Promise((ok,fail)=>{
  const w=new Worker('stockfish-19-lite-single.js'),no=()=>{clearTimeout(t);w.terminate();starting=null;fail()},t=setTimeout(no,30000);
  w.onerror=no;w.onmessage=e=>{if(e.data==='uciok'){clearTimeout(t);engine=w;ok()}};w.postMessage('uci');
 });
}
function evaluate(fen){return chain=chain.catch(()=>{}).then(()=>search(fen))}
function search(fen){
 if(cache[fen])return Promise.resolve(cache[fen]);
 const g=new Chess(fen);
 if(g.game_over())return Promise.resolve({cp:g.in_checkmate()?-10000:0});
 return new Promise(ok=>{
  let cp=0;engine.onmessage=e=>{
   const s=String(e.data),m=s.match(/score (cp|mate) (-?\d+)/);
   if(m&&!s.includes('bound'))cp=m[1]==='cp'?+m[2]:(+m[2]>0?10000:-10000);
   if(s.startsWith('bestmove'))ok(cache[fen]={cp,best:s.split(' ')[1]});
  };
  engine.postMessage('position fen '+fen);engine.postMessage('go depth 18 movetime 500');
 });
}
const chance=cp=>1/(1+Math.exp(-.00368208*cp));
