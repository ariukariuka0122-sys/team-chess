const socket = io();
const $ = id => document.getElementById(id);
const glyph = {wp:"♙",wn:"♘",wb:"♗",wr:"♖",wq:"♕",wk:"♔",bp:"♟",bn:"♞",bb:"♝",br:"♜",bq:"♛",bk:"♚"};
let myRole=null, state=null, selected=null, legalTargets=[];
socket.on("connect",()=>{$("connection").textContent="Серверт холбогдлоо";});
socket.on("disconnect",()=>{$("connection").textContent="Холболт тасарлаа";});
socket.on("notice",msg=>{$("status").textContent=msg;});
socket.on("joined",role=>{myRole=role;$("status").textContent=`Та ${role.team==="w"?"цагаан":"хар"} багийн ${role.piece.toUpperCase()} дүрсийг удирдана.`;});
socket.on("state",s=>{state=s;selected=null;render();});
$("join").onclick=()=>{
 socket.emit("joinGame",{code:$("room").value,name:$("name").value,team:$("team").value,piece:$("piece").value,makeCaptain:$("captain").checked});
};
document.querySelectorAll("[data-piece]").forEach(b=>b.onclick=()=>{
 if(!state||!myRole)return;
 socket.emit("approvePiece",{piece:b.dataset.piece});
});
function render(){
 if(!state)return;
 $("turn").textContent=state.gameOver?(state.checkmate?"Мад! Тоглоом дууслаа.":"Тэнцээ."):(state.turn==="w"?"Цагаан":"Хар")+" багийн ээлж"+(state.inCheck?" · Шаг!":"");
 $("whitePlayers").innerHTML=playerList("w");$("blackPlayers").innerHTML=playerList("b");
 const board=$("board");board.innerHTML="";
 const rows=state.board;
 rows.forEach((row,r)=>row.forEach((p,c)=>{
  const sq="abcdefgh"[c]+(8-r),el=document.createElement("div");
  el.className="square "+((r+c)%2?"dark":"light");
  if(selected===sq)el.classList.add("selected");
  if(legalTargets.includes(sq))el.classList.add(p?"capture":"target");
  el.textContent=p?glyph[p.color+p.type]:"";
  if(c===0){const co=document.createElement("span");co.className="coord";co.textContent=8-r;el.append(co);}
  if(r===7){const co=document.createElement("span");co.className="coord";co.style.left="auto";co.style.right="3px";co.style.top="auto";co.style.bottom="2px";co.textContent="abcdefgh"[c];el.append(co);}
  el.onclick=()=>squareClick(sq,p);board.append(el);
 }));
 const approved=state.approved;
 $("approvalText").textContent=approved?`${approved.color==="w"?"Цагаан":"Хар"} багийн ${approved.type.toUpperCase()} нүүхээр зөвшөөрөгдсөн.`:"Ахлагч ээлжийн багийн нүүх дүрсийг сонгоно.";
 document.querySelectorAll("[data-piece]").forEach(b=>b.classList.toggle("active",approved?.type===b.dataset.piece));
 $("status").textContent=state.gameOver?(state.checkmate?"Хаан мад болсон.":"Тоглолт тэнцээгээр дууссан."):`Өрөө: ${state.code} · ${state.players.length}/32 тоглогч · Таны дүрс: ${myRole?.piece?.toUpperCase()||"—"}`;
 $("moves").innerHTML=state.log.map(x=>`<li>${escapeHtml(x)}</li>`).join("");
}
function playerList(team){
 const ps=state.players.filter(p=>p.team===team);
 if(!ps.length)return '<span class="muted">Одоогоор тоглогчгүй</span>';
 return ps.map(p=>`<div class="player">${escapeHtml(p.name)} · ${p.piece.toUpperCase()} ${p.captain?"★ Ахлагч":""}</div>`).join("");
}
function squareClick(sq,piece){
 if(!myRole||!state||state.gameOver)return;
 if(selected){
  if(legalTargets.includes(sq)){
   const from=selected,to=sq;
   const moving=state.board.flat().find(x=>x?.square===from);
   let promotion;
   if(moving?.type==="p"&&(to.endsWith("8")||to.endsWith("1"))){
    const choice=(prompt("Хүүг юунд хувиргах вэ? q=Бэрс, r=Тэрэг, b=Тэмээ, n=Морь","q")||"q").toLowerCase();
    promotion=["q","r","b","n"].includes(choice)?choice:"q";
   }
   socket.emit("makeMove",{from,to,promotion});selected=null;legalTargets=[];return;
  }
  selected=null;legalTargets=[];
 }
 if(piece&&piece.color===myRole.team&&piece.type===myRole.piece&&state.approved?.type===piece.type&&state.approved?.color===piece.color){
  selected=sq;legalTargets=legalMovesFor(sq);render();
 }
}
function legalMovesFor(from){
 // Client-side highlighting is a convenience only; the server validates every move.
 // Build legal targets using a small local chess.js instance from the authoritative FEN.
 try{
  const chess=new window.Chess(state.fen);
  return chess.moves({square:from,verbose:true}).map(m=>m.to);
 }catch{return [];}
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
