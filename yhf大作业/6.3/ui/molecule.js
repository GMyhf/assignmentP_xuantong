"use strict";

const Molecule = (() => {
  const cache = new WeakMap();
  const colors = ["", "#c3f38a", "#7fc2ff", "#ffad82", "#bfabff"];
  function mix(hex,v) {
    const vals = [1,3,5].map(k=>parseInt(hex.slice(k,k+2),16));
    return "rgb("+vals.map(x=>Math.round(v>0? x+(255-x)*v : x*(1+v))).join(",")+")";
  }
  function mount(canvas,candidate,onSelect) {
    const {graph,groups} = candidate;
    if (!cache.has(candidate)) cache.set(candidate,Geometry.orientation(candidate));
    const original=cache.get(candidate);
    const groupIds = graph.map((_,i)=>groups.findIndex(g=>g.includes(i)));
    const ctx=canvas.getContext("2d");
    let points=original, projected=[], focus=null, path=null, start=null;
    canvas.tabIndex=0;
    canvas.title="拖动或用方向键旋转，双击或按 Home 恢复角度。点选原子可定位整组等价碳。";
    canvas.setAttribute("aria-label",candidate.name+" · 碳骨架模型，球上的字母对应等价碳组");
    function render() {
      const w=canvas.clientWidth, h=canvas.clientHeight;
      if (!w || !h) return;
      const ratio=Math.min(2.2,Math.max(1.4,window.devicePixelRatio || 1));
      canvas.width=Math.round(w*ratio);
      canvas.height=Math.round(h*ratio);
      ctx.scale(ratio,ratio);
      const x=points.map(p=>p[0]), y=points.map(p=>p[1]);
      const dx = Math.max(...x)-Math.min(...x), dy=Math.max(...y)-Math.min(...y);
      const scale = Math.min((w-22)/(dx+.74),(h-17)/(dy+.74),118);
      const mx=(Math.max(...x)+Math.min(...x))/2, my=(Math.max(...y)+Math.min(...y))/2;
      const radius=Math.min(scale*0.265,29);
      projected=points.map(([u,v,z],i)=>({x:w/2+(u-mx)*scale,y:h/2+(v-my)*scale,z,i,r:radius*(1+Math.tanh(z)*.095)}));
      const layers=[];
      projected.forEach((a,i)=>{
        for (const j of graph[i]) if (j>i) {
          const b = projected[j];
          const highlighted = path?.some((k,q)=>q>0 && ((k===i&&path[q-1]===j)||(k===j&&path[q-1]===i)));
          layers.push({z:(a.z+b.z)/2-.3,paint:()=>{
            const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
            if (len < 1) return;
            const width=radius*.52;
            const grad=ctx.createLinearGradient(a.x-dy/len*width/2,a.y+dx/len*width/2,
              a.x+dy/len*width/2,a.y-dx/len*width/2);
            const base=highlighted?"#ffcd69":"#a9bddd";
            grad.addColorStop(0,mix(base,-.66));
            grad.addColorStop(.64,mix(base,.22));
            grad.addColorStop(1,mix(base,-.27));
            ctx.strokeStyle=grad;
            ctx.lineCap="round";
            ctx.lineWidth=width;
            ctx.globalAlpha=focus==null ? 1 : .56;
            ctx.beginPath(); ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
            ctx.globalAlpha=1;
          }});
        }
        layers.push({z:a.z+.35,paint:()=>{
          const {x,y,r}=a, base=colors[graph[i].length];
          const chosen=groupIds[i]===focus || !!path?.includes(i);
          const ball=ctx.createRadialGradient(x-.32*r,y-.43*r,.03*r,x,y,r);
          ball.addColorStop(0,mix(base,.78));ball.addColorStop(.42,mix(base,.12));
          ball.addColorStop(.78,mix(base,-.055));ball.addColorStop(1,mix(base,-.44));
          if (chosen) {
            ctx.beginPath();ctx.arc(x,y,r+3,0,Math.PI*2);
            ctx.strokeStyle=path ? "#ffd577" : "#fff"; ctx.lineWidth=1.8;ctx.stroke();
          }
          ctx.globalAlpha=focus==null || chosen ? 1 : .36;
          ctx.fillStyle=ball;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
          ctx.fillStyle="#14253f"; ctx.textAlign="center";ctx.textBaseline="middle";
          ctx.font=`700 ${Math.max(9,Math.min(16,r*.90))}px Consolas, sans-serif`;
          ctx.fillText(String.fromCharCode(65+groupIds[i]),x,y+.5);
          ctx.globalAlpha=1;
        }});
      });
      layers.sort((a,b)=>a.z-b.z).forEach(l=>l.paint());
    }
    function reset() { points=original;render(); }
    canvas.onpointerdown=e=>{
      if (e.button!==0) return;
      canvas.setPointerCapture(e.pointerId);
      start={x:e.clientX,y:e.clientY,points};
    };
    canvas.onpointermove=e=>{
      if (!start || !canvas.hasPointerCapture(e.pointerId)) return;
      const dx=e.clientX-start.x,dy=e.clientY-start.y;
      if (Math.abs(dx)+Math.abs(dy)>3) {
        points=Geometry.turn(start.points,dx*.013,-dy*.013);
        render();
      }
    };
    canvas.onpointerup=e=>{
      if (!start || !canvas.hasPointerCapture(e.pointerId)) return;
      canvas.releasePointerCapture(e.pointerId);
      if (Math.hypot(e.clientX-start.x,e.clientY-start.y)<4) {
        const box=canvas.getBoundingClientRect();
        const target=projected.slice().sort((a,b)=>b.z-a.z).find(p=>
          Math.hypot(e.clientX-box.left-p.x,e.clientY-box.top-p.y)<p.r+6);
        onSelect(target?groupIds[target.i]:null);
      }
      start=null;
    };
    canvas.onpointercancel=()=>{start=null;};
    canvas.ondblclick=reset;
    canvas.onkeydown=e=>{
      const keys={ArrowLeft:[-.22,0],ArrowRight:[.22,0],ArrowUp:[0,.22],ArrowDown:[0,-.22]};
      if (e.key==="Home") {e.preventDefault();reset();}
      if (Object.hasOwn(keys,e.key)) {e.preventDefault();points=Geometry.turn(points,...keys[e.key]);render();}
    };
    render();
    const disconnect=Plot.watch(canvas,render);
    return {
      reset,render,dispose:disconnect,
      highlight(group=null,fragment=null) {
        focus=group;
        path=fragment ? candidate.fragments.get(fragment)?.[0] : null;
        render();
      }
    };
  }
  return {mount,colors};
})();
