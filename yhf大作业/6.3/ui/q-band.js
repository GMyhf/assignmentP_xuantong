"use strict";
// Q1 peaks form three narrow groups. Give each group its own linear axis in
// physical units. Group membership affects layout only, never the alignment.
const QBand=(()=>{
  const {ink,muted,line,dot,label,peach}=Plot;
  const {fixed:f}=UI;
  function plot(el,s,result,pick,colors) {
    const width=Math.max(220,el.clientWidth),height=Math.max(300,el.clientHeight);
    const left=width<400?34:54,right=width-16;
    const groups=QNuclear.isotopologues.map(id=>({id,lines:result.all.filter(p=>p.id===id),obs:[]}));
    const centers=groups.map(g=>g.lines.reduce((sum,p)=>sum+p.shift,0)/g.lines.length);
    const points=[];
    result.obs.forEach((value,index)=>{
      const match=result.best.pairs.find(p=>p.index===index);
      const lane=match?groups.findIndex(g=>g.id===match.id):
        centers.reduce((k,c,i)=>Math.abs(value-c)<Math.abs(value-centers[k])?i:k,0);
      groups[lane].obs.push({value,index,match});
    });
    let svg=label(left,14,"上方为观测，下方为预测",muted,"start",11)+
      label(right,14,"cm⁻¹",muted,"end",11);
    const rowHeight=(height-20)/3;
    groups.forEach(({id,lines,obs},lane)=>{
      const color=colors[id],y=20+(lane+.47)*rowHeight;
      const all=[...lines.map(p=>p.shift),...obs.map(p=>p.value)];
      const pad=Math.max(2,(Math.max(...all)-Math.min(...all))*.065);
      const lo=Math.min(...all)-pad,hi=Math.max(...all)+pad;
      const pos=x=>left+(x-lo)*(right-left)/(hi-lo);
      svg+=label(left-9,y+3,QNuclear.isotopes[id].label,color,"end",12,700);
      svg+=line(left,y,right,y,"#69849e",1);
      for(const tick of Plot.ticks(lo,hi,width<410?3:7)) {
        const x=pos(tick);
        if (x>width-15) continue;
        svg+=line(x,y+20,x,y+25,"#66829a",1)+label(x,y+39,UI.compact(tick,1));
      }
      for (const p of lines) {
        const active=obs.some(o=>o.match?.j===p.j);
        svg+=line(pos(p.shift),y+2,pos(p.shift),y+18,active?color:"#748aa4",active?2.8:1.5);
      }
      for (const {value,index,match} of obs) {
        const x=pos(value),selected=index===s.chosen,stroke=match?color:peach;
        points.push({x,y,index});
        svg+=line(x,y-19,x,y-2,stroke,selected?3.5:2.2);
        if (match) svg+=line(x,y-2,pos(match.shift),y+2,stroke,1.3);
        if (selected) {
          const text=f(value,3)+(match?" · Q("+match.j+")":"");
          const mid=UI.clamp(x,left+43,right-45);
          svg+=dot(x,y-16,stroke,4.5,ink,1)+label(mid,y-26,text,ink,"middle",11.5,600);
        }
      }
    });
    el.innerHTML=`<svg viewBox="0 0 ${width} ${height}" width="100%" height="100%" role="img"
      aria-label="Q₁ 振动拉曼三段峰表，轴分别标注绝对位移。上方观测，下方预测。">${svg}</svg>`;
    el.classList.add("interactive");
    el.onpointermove=el.onpointerup=null;
    el.onpointerdown=e=>{
      if(e.button!==0) return;
      const rect=el.getBoundingClientRect();
      const x=(e.clientX-rect.left)*width/rect.width,y=(e.clientY-rect.top)*height/rect.height;
      const distance=p=>(p.x-x)**2+4*(p.y-10-y)**2;
      const best=points.reduce((a,b)=>distance(a)<=distance(b)?a:b);
      if (Math.abs(best.y-y)<rowHeight*.56) pick(best.index);
    };
  }
  return {plot};
})();
