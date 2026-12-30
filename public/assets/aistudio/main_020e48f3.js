// Settings
const BOARDS={blue:['#e9edf5','#7f92b8'],green:['#ecedd4','#739552'],brown:['#f0d9b5','#b58863']};
function apply(){
 const s=data.settings,r=document.documentElement;
 s.theme?r.dataset.theme=s.theme:delete r.dataset.theme;
 r.style.setProperty('--lt',BOARDS[s.board][0]);r.style.setProperty('--dk',BOARDS[s.board][1]);
 document.body.classList.toggle('nocoords',!s.coords);
}
for(const id of ['theme','board','coords','eval','retention','sound']){
 const box=$('s-'+id),check=box.type==='checkbox';
 const value=id==='sound'?!data.mute:data.settings[id];check?box.checked=value:box.value=value;
 box.onchange=()=>{
  const v=check?box.checked:id==='retention'?+box.value:box.value;
  if(id==='sound'){data.mute=!v;muteLabel()}else data.settings[id]=v;
  save();apply();if(id==='retention')location.reload();
 };
}
$('mute').addEventListener('click',()=>$('s-sound').checked=!data.mute);
let lastMode='learn';
$('menu').onclick=()=>{if(mode==='settings')go(lastMode);else{lastMode=mode;go('settings')}};
$('linepick').onchange=e=>choose(e.target.value);
$('export').onclick=()=>{$('backup').value=JSON.stringify(data);$('backup').select();navigator.clipboard?.writeText($('backup').value).then(()=>$('bnote').textContent='Copied.',()=>$('bnote').textContent='Select the text and copy it.')};
$('import').onclick=()=>{
 try{const d=JSON.parse($('backup').value);if(!d||typeof d.c!=='object')throw 0;Object.assign(data,d);save();location.reload()}
 catch(e){$('bnote').textContent='That isn’t a valid backup.'}
};
$('flip').addEventListener('click',()=>{if(explore)setTimeout(identify)});
if(window.Chess&&window.FSRS){apply();migrate();muteLabel();fill();go('learn')}else say('A library didn’t load. Reload the page.');
// Keep the current move in view
const list=$('moves');new MutationObserver(()=>{const b=list.querySelector('b');list.scrollLeft=b?b.offsetLeft-list.clientWidth/2:list.scrollWidth}).observe(list,{childList:true});
// Arrow keys: left and right step through moves, up and down jump to the start or end
addEventListener('keydown',e=>{
 const k={ArrowLeft:['back',1],ArrowRight:['fwd',1],ArrowUp:['back',999],ArrowDown:['fwd',999]}[e.key];
 if(!k||e.ctrlKey||e.metaKey||e.altKey||e.target.matches('input,textarea,select')||!$('board').offsetParent)return;
 e.preventDefault();for(let i=0;i<Math.min(k[1],game.history().length);i++)$(k[0]).click();
});
