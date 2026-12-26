"use strict";

// The graphs share the same thermodynamic model and composition axis.
const PhaseCharts = (() => {
  const {id,compact,fixed,clamp} = UI;
  const {graph,ink,blue,peach,lime,teal,line,label,dot} = Plot;
  const TH=Thermodynamics;
  const palette=["#21245a","#4546ae","#3d7fd1","#319fca","#28c6b3","#90e689","#d6f474","#ffda86"];
  const colors=Array.from({length:512},(_,i)=>{
    const p=i/511*(palette.length-1), k=Math.min(Math.floor(p),palette.length-2);
    const result=[1,3,5].map(j=>{
      const a=parseInt(palette[k].slice(j,j+2),16),b=parseInt(palette[k+1].slice(j,j+2),16);
      return Math.round(a+(b-a)*(p-k));
    });
    return result;
  });
  function paintCells(canvas,field) {
    if (!canvas) return;
    const n=field.n, cells=field.values, scale=3, width=n*scale;
    const ctx=canvas.getContext("2d",{alpha:false});
    if (canvas.width!==width) { canvas.width=width;canvas.height=width; }
    const image=ctx.createImageData(width,width), data=image.data;
    // Only the display is interpolated. Metrics and exports use the raw 80×80 cells.
    let k=0;
    for (let y=0;y<width;y++) {
      const v=(y+.5)/scale-.5, j=Math.floor(v), f=v-j, ty=(j+n)%n*n, by=(j+1)%n*n;
      for (let x=0;x<width;x++) {
        const u=(x+.5)/scale-.5, i=Math.floor(u), a=u-i, lx=(i+n)%n, rx=(i+1)%n;
        const value=(1-f)*((1-a)*cells[ty+lx]+a*cells[ty+rx])+f*((1-a)*cells[by+lx]+a*cells[by+rx]);
        const c=colors[clamp(Math.round(value*511),0,511)];
        data[k++]=c[0];data[k++]=c[1];data[k++]=c[2];data[k++]=255;
      }
    }
    ctx.putImageData(image,0,0);
  }
  let cache=null;
  function lines(omega,ratio,tc,xc) {
    if (cache?.omega===omega && cache.ratio===ratio) return cache;
    // Sample more densely near the critical point where dx/dT diverges.
    const samples=Array.from({length:57},(_,i)=>{
      const T=tc-(tc-100)*((56-i)/56)**2;
      return {T,...TH.phaseBounds(T,omega,ratio*omega)};
    });
    function branch(key) {
      const left=samples.map(p=>[p[key][0],p.T]);
      const right=samples.slice(0,-1).reverse().map(p=>[p[key][1],p.T]);
      return [...left,...right];
    }
    cache={omega,ratio,tc,xc,binodal:branch("binodal"),spinodal:branch("spinodal")};
    return cache;
  }
  function marker(g,a,b) {
    return dot(g.px(a),g.py(b),ink,10,"none",0).replace("<circle",'<circle opacity=".16"')+
      dot(g.px(a),g.py(b),ink,5.5,"#19253d",2);
  }
  function phaseMap(state,r,choose) {
    const {T,omega,ratio,x}=state, {tc,xc}=r;
    const {binodal,spinodal}=lines(omega,ratio,tc,xc);
    const max=Math.min(1200,Math.max(Math.ceil(tc*1.26/50)*50,Math.ceil(T/50)*50));
    const g=graph(id("phase-chart"),{x:[0,1],y:[100,max],xlabel:"B 的摩尔分数 x",ylabel:"T / K",
      xTicks:Plot.axisValues(0,1,5),left:42,right:17,top:24,bottom:40});
    const {px,py,l,b,curve}=g;
    let art=curve(binodal,blue,2.4,"","#659bf52a")+curve(spinodal,peach,1.9,"5 4","#ef9b6635");
    art+=line(l,py(T),px(x),py(T),ink,1,"3 4")+line(px(x),py(T),px(x),b,ink,1,"3 4");
    if (r.regime==="below") {
      const [a,c]=r.binodal;
      art+=line(px(a),py(T),px(c),py(T),lime,1.8);
      art+=dot(px(a),py(T),lime,4)+dot(px(c),py(T),lime,4);
    }
    const low=100+.32*(tc-100);
    if (Math.abs(T-low)/(max-100)>.085 || Math.abs(x-xc)>.19) {
      art+=label(px(xc),py(low),"失稳区","#f2ceb2","middle",12,500);
    }
    art+=dot(px(xc),py(tc),teal,4.5)+label(px(xc),py(tc)-13,"Tc "+compact(tc,1)+" K",teal,"middle",11,600);
    art+=marker(g,x,T);
    g.draw(art,`二元溶液相图，温度 ${fixed(T,2)} K，总组成 ${fixed(x,4)}。蓝色为共存边界，橙色为失稳边界。`);
    g.pick((a,t)=>choose(+fixed(a,3),Math.round(t)));
  }
  function freeEnergy(state,r,choose) {
    const {T,omega,x,ratio}=state,L=omega*ratio;
    const points=TH.sampleCurve(T,omega,500,L);
    const hull=TH.lowerHull(points);
    const raw=points.map(p=>[p.x,p.g/1000]);
    const values=raw.map(p=>p[1]);
    const en=a=>TH.freeEnergy(T,omega,a,L)/1000;
    const lo=Math.min(...values),hi=Math.max(...values),d=Math.max(hi-lo,.01);
    const g=graph(id("phase-chart"),{x:[0,1],y:[lo-d*.12,hi+d*.14],xlabel:"B 的摩尔分数 x",
      ylabel:"ΔGₘᵢₓ / (kJ·mol⁻¹)",left:51,top:37,xTicks:Plot.axisValues(0,1,5)});
    const {px,py,curve,b}=g;
    let art="";
    if (r.regime==="below") {
      const [a,z]=r.binodal, [s,u]=r.spinodal;
      art+=curve([[s,lo-d*.12],[s,hi+d*.14],[u,hi+d*.14],[u,lo-d*.12]],"none",0,"","#ffab820d");
      const inside=raw.filter(([v])=>v>a && v<z);
      art+=curve([[a,en(a)],...inside,[z,en(z)]],"none",0,"","#bef4a927");
      art+=curve([[a,en(a)],[z,en(z)]],lime,2.5);
    }
    art+=curve(raw,blue,2.4);
    const jump=hull.findIndex((p,i)=>i && p.x-hull[i-1].x>1.5/500);
    if (jump>0) {
      for (const i of [jump-1,jump]) {
        const p=hull[i];art+=dot(px(p.x),py(p.g/1000),"none",7.3,Plot.violet,1.5);
      }
    }
    if (r.regime==="below") {
      for (const a of r.spinodal) art+=dot(px(a),py(en(a)),peach,3.9);
      for (const a of r.binodal) art+=dot(px(a),py(en(a)),lime,4.4);
    }
    if (r.fractions) {
      art+=line(px(x),py(r.homogeneous/1000),px(x),py(r.equilibrium/1000),ink,1.5,"3 4");
      art+=dot(px(x),py(r.equilibrium/1000),lime,4);
    }
    art+=line(px(x),py(r.homogeneous/1000),px(x),b,ink,1,"3 5")+marker(g,x,r.homogeneous/1000);
    g.draw(art,`均相混合自由能和公切线，x = ${compact(x,4)} 时均相与平衡态的差为 ${compact(r.homogeneous-r.equilibrium,4)} J/mol。`);
    g.pick(a=>choose(+fixed(a,3),T));
    return jump<0?null:[hull[jump-1].x,hull[jump].x];
  }
  return {palette,paintCells,phaseMap,freeEnergy};
})();
