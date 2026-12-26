"use strict";
const QCharts = (() => {
  const {fixed,compact,clamp}=UI;
  const {lime,peach,blue,teal,violet,ink,muted,label,dot,line,key,graph}=Plot;
  const {BOHR,EV}=QElectron;
  const series = {
    energy:[["rhf","RHF",peach],["uhf","UHF",blue,"5 4"],["fci","FCI",lime]],
    same:[["rhf","RHF",peach],["uhfSame","UHF",blue,"5 4"],["same","FCI",lime]],
    spin:[["s2","UHF 自旋平方",blue],["zero","纯单重态",lime,"6 4"]],
    natural:[["sigmaG","成键 σg",teal],["sigmaU","反键 σu",peach]]
  };
  const ymin={same:-2,spin:-.04,natural:-.08}, ymax={same:53,spin:1.06,natural:2.13};
  const ytitle={energy:"E − 2E(H) / eV",same:"同侧概率 / %",spin:"⟨S²⟩ / ℏ²",natural:"占据数 / e⁻"};
  function dissociation(el,p,s,q,pick) {
    const type=s.curve, curves=series[type], cf=p.cf*BOHR;
    const limit=p.fci.limit;
    function value(row,name) {
      if (type==="energy") return (row[name]-limit)*EV;
      if (type==="same") return (name==="rhf" ? .5 : row[name])*100;
      return name==="zero" ? 0 : row[name];
    }
    const lo=.38, hi=4.2;
    const data=p.rows.filter(x=>x.r*BOHR>=lo && x.r*BOHR<=hi);
    const ends=[lo,hi].map(x=>({r:x/BOHR,...Object.fromEntries(
      ["fci","rhf","uhf"].map(k=>[k,p[k].v(x/BOHR)]))}));
    if (type==="energy") {data.unshift(ends[0]); data.push(ends[1]);}
    const y=type==="energy" ? [Math.floor((p.fci.min.energy-limit)*EV-.4),
      Math.ceil(Math.max(...data.map(r=>value(r,"rhf")))+.5)] : [ymin[type],ymax[type]];
    const g=graph(el,{x:[lo,hi],y,xlabel:"核间距 R / Å",ylabel:ytitle[type],left:41,right:14});
    const snapshot=QElectron.compact(q);
    let svg=line(g.px(cf),g.top,g.px(cf),g.b,"#b8a3ff9e",1.25,"2 4");
    if (g.w>400 && Math.abs(s.r-cf)>.3) {
      svg+=label(g.px(cf)+5,g.top+12,"CF "+fixed(cf,3),violet,"start",11);
    }
    for (const [name,,color,dash] of curves) {
      const pts=data.map(r=>[r.r*BOHR,value(r,name)]);
      svg+=g.curve(pts,color,2.45,dash);
    }
    if (type==="energy" && g.w>460) {
      const y0=(p.fci.min.energy-limit)*EV, x0=p.fci.min.r*BOHR;
      svg+=line(g.px(x0),g.py(y0),g.px(2.4),g.py(y0),"#9cb97e88",1,"3 4");
      svg+=label(g.px(2.45),g.py(y0)+3,"Dₑ = "+fixed(-y0,3)+" eV",lime,"start");
    }
    svg+=g.cursor(s.r,fixed(s.r,3)+" Å");
    for (const [name,,color] of curves) svg+=dot(g.px(s.r),g.py(value(snapshot,name)),color,4.5);
    g.draw(svg,"沿氢分子断键坐标比较 "+ytitle[type]);
    g.pick(x=>pick(x));
  }
  function vib(el,system,s,pick) {
    const {states,min,limit,h}=system.neutral, level=states[s.v];
    const value=e=>(e-min.energy)*EV, ceiling=value(limit);
    const y=[-.18,ceiling+.58], hi=clamp((level.mean+4*level.sigma)*BOHR+.28,1.82,5.6);
    const g=graph(el,{x:[.25,hi],y,xlabel:"核间距 R / Å",ylabel:"相对势阱底 / eV",left:36,right:23});
    const curve=[],maxv=Math.min(states.length,Math.max(8,s.v+2)), spans=[];
    for (let i=0;i<h.xs.length;i++) {
      const x=h.xs[i]*BOHR;
      if (x>hi) break;
      const e=value(h.diag[i]+2*h.off);
      if (x<.25) continue;
      if (e<=y[1]) curve.push([x,e]);
      for (let j=0;j<maxv;j++) if (e<=value(states[j].e)) {
        if (!spans[j]) spans[j]=[x,x]; else spans[j][1]=x;
      }
    }
    const y0=value(level.e), amp=Math.max(...level.psi.map(Math.abs));
    let svg=line(g.l,g.py(ceiling),g.r,g.py(ceiling),"#9daac6",1,"3 4")+
      label(g.r,g.py(ceiling)-6,system.id==="HD"?"H + D":system.id==="D2"?"D + D":"H + H",muted,"end");
    const dist=[];
    for (let i=0;i<h.xs.length;i++) {
      const x=h.xs[i]*BOHR;
      if (x<.25 || x>hi) continue;
      const a=level.psi[i]/amp;
      dist.push([x,y0+(s.shape==="wave"?a:a*a)*.105*ceiling]);
    }
    svg+=g.curve(dist,teal,1.7,"",teal+"32");
    svg+=g.curve(curve,blue,2.4);
    for (let i=0;i<maxv;i++) {
      const yy=g.py(value(states[i].e)), [a,b]=spans[i] || [.3,hi];
      svg+=line(g.px(a),yy,g.px(b),yy,i===s.v?lime:"#98acca9c",i===s.v?2:1);
      if (i===s.v) svg+=label(Math.min(g.r-3,g.px(b)+12),yy-7,"v = "+i,lime,"end",12,650);
    }
    g.draw(svg,system.ref.label+" 的 J=0 振动态，v = "+s.v+"，"+level.nodes+" 个节点");
    g.pick((x,v)=>{
      let best=0;
      for (let j=1;j<maxv;j++) if (Math.abs(value(states[j].e)-v)<Math.abs(value(states[best].e)-v)) best=j;
      pick(Math.min(11,best));
    });
  }
  function photo(el,fc,s,pick) {
    const envelope=QNuclear.broaden(fc,s.width/1000);
    const scale=s.width/1000/Math.sqrt(8*Math.log(2))*Math.sqrt(2*Math.PI);
    const curve=envelope.map(([x,y])=>[x,scale*y]);
    const low=curve[0][0], high=curve.at(-1)[0], ymax=Math.max(...curve.map(row=>row[1]))*1.15;
    const g=graph(el,{x:[low,high],y:[0,ymax],xlabel:"束缚能 / eV",ylabel:"FC 因子",left:46,right:15,
      top:30,bottom:39,minHeight:146});
    let svg=g.curve(curve,blue,1.9,"",blue+"1b");
    for (const v of fc.lines) {
      const selected=v.v===s.final;
      const x=g.px(v.ev), y=g.py(v.weight);
      svg+=line(x,g.b,x,y,selected?lime:peach,selected?3.4:2);
      if (selected || v.weight>.012) svg+=dot(x,y,selected?lime:peach,selected?4.4:2.6,"#132035",1);
    }
    svg+=g.cursor(fc.lines[s.final].ev,"v′ = "+s.final,lime);
    g.draw(svg,"模拟电离振动进展，棒高为 Franck–Condon 因子");
    g.pick(x=>{
      const nearest=fc.lines.reduce((a,b)=>Math.abs(b.ev-x)<Math.abs(a.ev-x)?b:a);
      pick(nearest.v);
    });
  }

  function overlap(el,fc,s) {
    const {neutral,ion}=fc.system, a=neutral.states[s.initial], b=ion.states[s.final], h=ion.h;
    const end=clamp((b.mean+2.7*b.sigma)*BOHR,1.95,6), x=[.25,end];
    const f=1/Math.sqrt(h.step*BOHR), dy=Math.max(...a.psi.map(Math.abs),...b.psi.map(Math.abs))*f*1.12;
    const g=graph(el,{x,y:[-dy,dy],xlabel:"核间距 R / Å",ylabel:"χ / Å⁻¹ᐟ²",left:46,right:15,
      yTicks:[-1,0,1],top:22,bottom:37,minHeight:120});
    const A=[],B=[],positive=[],negative=[];
    for (let i=0;i<h.xs.length;i++) {
      const r=h.xs[i]*BOHR;
      if (r<x[0] || r>x[1]) continue;
      const y=a.psi[i]*f,z=b.psi[i]*f;
      A.push([r,y]); B.push([r,z]);
      positive.push([r,Math.max(0,y*z/dy)]);negative.push([r,Math.min(0,y*z/dy)]);
    }
    g.draw(g.curve(positive,"none",0,"",lime+"45")+g.curve(negative,"none",0,"",peach+"55")+
      g.curve(A,teal,1.8)+g.curve(B,peach,1.8),"中性和离子振动波函数，阴影为缩放后的乘积");
  }
  function moving(el,fc,packet) {
    const {neutral,ion}=fc.system, a=neutral.states[fc.initial], h=ion.h, x=[.27,fc.initial===0 ? 2.5 : 3.65];
    const f=1/(h.step*BOHR), yMax=Math.max(5,Math.ceil(1.13*f*Math.max(...a.psi.map(t=>t*t),...packet.probability)));
    const g=graph(el,{x,y:[0,yMax],xlabel:"核间距 R / Å",ylabel:"概率密度 / Å⁻¹",left:37,right:16,
      minHeight:144,top:30,bottom:39});
    const A=[],B=[];
    for (let i=0;i<h.xs.length;i++) {
      const r=h.xs[i]*BOHR;
      if (r<x[0] || r>x[1]) continue;
      A.push([r,f*a.psi[i]**2]); B.push([r,f*packet.probability[i]]);
    }
    const mid=packet.mean*BOHR;
    let svg=g.curve(A,peach,1.6,"4 4")+g.curve(B,teal,2.1,"",teal+"35");
    if (mid<x[1]) svg+=g.cursor(mid,fixed(mid,3)+" Å",lime);
    g.draw(svg,"突然电离后的离子振动波包，"+fixed(packet.fs,1)+" fs");
  }
  function history(el,trace,s,pick) {
    const g=graph(el,{x:[0,240],y:[0,1.05],xlabel:"时间 / fs",ylabel:"返回概率",left:37,right:16,
      minHeight:116,top:25,bottom:36,yTicks:[0,.5,1]});
    g.draw(g.curve([[0,0],...trace,[240,0]],"none",0,"",blue+"1c")+g.curve(trace,blue,1.6)+g.cursor(s.time,fixed(s.time,1)+" fs",lime),
      "振动波包与初始投影的重叠模平方");
    g.pick(t=>pick(t));
  }
  function legend(type) {
    return series[type].map(([,name,c,d])=>key(c,name,d?"dashed":"line")).join("")+key(violet,"CF 点","dashed");
  }
  return {dissociation,vib,photo,overlap,moving,history,legend};
})();
