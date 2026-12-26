"use strict";
// Orthographic rendering of actual 3D isosurfaces of revolution. The sigma
// fields and one-particle probabilities used here are cylindrically symmetric.
const QScene = (() => {
  const {fixed,clamp}=UI;
  const rad=Math.PI/180, tau=2*Math.PI;
  // Keep both halves of a comparison when rotating the two views together.
  const profiles=new Map();
  const surface=document.createElement("canvas");
  const paints=[
    [[27,83,161],[59,195,247],[173,251,255]],
    [[32,106,118],[65,220,193],[194,255,227]],
    [[157,56,73],[249,142,103],[255,231,185]]
  ];
  function profile(q,state) {
    const key=[q.data.key,q.data.r,state.field,state.method,state.iso].join("|");
    if (profiles.has(key)) return profiles.get(key);
    const spec=QExport.field(q,state.field,state.method), sample=QElectron.sampler(q,spec.coeff);
    const half=q.data.r/2, extent=half+3.6, n=440, step=2*extent/n;
    const positive=spec.orbital ? 0 : 1;
    const levels=[.20,1,3.5].map(scale=>({
      threshold:scale*state.iso/1000,r2:new Float64Array(n+1),sign:new Uint8Array(n+1)
    }));
    // Radius of the outermost crossing along a transverse ray. Square the
    // orbital for geometry only, preserving its sign separately for colour.
    for (let i=0;i<=n;i++) {
      const x=i*step-extent;
      let last=0, lastY=3.7, j=0;
      for (let k=72;k>=0 && j<levels.length;k--) {
        const y=3.6*k/72, amp=sample(x,y,0), value=spec.orbital ? amp*amp : amp;
        while (j<levels.length && value>=levels[j].threshold) {
          const s=levels[j++];
          const f=clamp((s.threshold-last)/(value-last || 1),0,1);
          s.r2[i]=(lastY+f*(y-lastY))**2;
          s.sign[i]=amp<0 ? 2 : positive;
        }
        last=value; lastY=y;
      }
      while (j<levels.length) {
        const s=levels[j++];
        // Continue rho^2 below zero to get a smooth cap at the axis.
        s.r2[i]=Math.max(-.4,(last/s.threshold-1)*.5);
      }
    }
    const data={key,levels,half,extent,n,step,positive,spec};
    if (profiles.size>=4) profiles.delete(profiles.keys().next().value);
    profiles.set(key,data);
    return data;
  }
  // Each ray column u is traversed front to back. At depth d the squared
  // vertical half-width is rho(x)^2-w^2. Only new rows need shading.
  function raster(prof,pitch,roll,scale,fast) {
    const c=Math.cos(pitch),s=Math.sin(pitch), cr=Math.cos(roll),sr=Math.sin(roll);
    const {extent,step,half,levels}=prof;
    const nx=Math.ceil((half*c+3.6)*scale), ny=Math.ceil(3.6*scale);
    const width=2*nx+1, height=2*ny+1, dz=fast ? .055:.019, maxD=half*Math.abs(s)+3.6;
    if (surface.width!==width || surface.height!==height) {surface.width=width; surface.height=height;}
    const g=surface.getContext("2d"), tex=g.createImageData(width,height), buf=tex.data;
    const lx=-.41*cr-.56*sr, ly=.41*sr-.56*cr;
    for (let col=0;col<width;col++) {
      const u=(col-nx)/scale;
      for (let pass=0;pass<levels.length;pass++) {
        const {r2,sign}=levels[pass];
        let seen=0, prev=-100;
        for (let d=maxD;d>=-maxD;d-=dz) {
          const index=(c*u+s*d+extent)/step, a=Math.floor(index);
          if (a<0 || a>=prof.n) continue;
          const w=c*d-s*u;
          const bound=r2[a]+(index-a)*(r2[a+1]-r2[a])-w*w;
          if (bound>=seen*seen/(scale*scale)) {
            const end=Math.min(ny,Math.floor(Math.sqrt(bound)*scale));
            for (;seen<=end;seen++) {
              const v=seen/scale;
              const z=d+dz*clamp((bound-v*v)/(bound-prev || 1),0,1);
              const x=c*u+s*z, offset=c*z-s*u;
              const k=clamp(Math.round((x+extent)/step),1,prof.n-1);
              const dx=-(r2[k+1]-r2[k-1])/(4*step), len=Math.sqrt(dx*dx+v*v+offset*offset)||1;
              const nu=(dx*c-offset*s)/len, nv=v/len, nz=clamp((dx*s+offset*c)/len,0,1);
              const rim=(1-nz)**2, edge=Math.pow(1-nz,6);
              const inside=r2[k]<0 ? (r2[k+1]>r2[k-1] ? k+1:k-1) : k;
              const palette=paints[sign[inside]];
              const arg=Math.atan2(v,offset);
              const meridian=Math.abs(Math.sin(10*arg));
              const ring=Math.abs(Math.sin((x+half)*Math.PI/.32));
              const mesh=pass===1 && !fast && (meridian<.055 || ring<.06) ? .11 : 0;
              for (let side=seen?-1:1;side<=1;side+=2) {
                const p=((ny+seen*side)*width+col)*4;
                const light=lx*nu+ly*nv*side+.72*nz;
                const specular=Math.pow(Math.max(0,-.205*nu-.36*nv*side+.91*nz),30);
                const diffuse=clamp(.27+.56*light+.3*nz+.2*rim,0,1);
                const alpha=pass===0 ? .027+.11*nz+.15*rim+.15*edge :
                  pass===1 ? .75+.16*rim : .19*nz+.13;
                const old=buf[p+3]/255, total=alpha+(1-alpha)*old;
                for (let ch=0;ch<3;ch++) {
                  const [lo,mid,hi]=palette;
                  const body=lo[ch]*(1-diffuse)+mid[ch]*diffuse;
                  const tint=pass===0 ? mid[ch] : pass===2 ? hi[ch] :
                    body+(hi[ch]-body)*(rim*.85+.35*edge+mesh+specular*.63)+specular*36;
                  buf[p+ch]=(tint*alpha+buf[p+ch]*old*(1-alpha))/total;
                }
                buf[p+3]=total*255;
              }
            }
          }
          prev=bound;
        }
      }
    }
    g.putImageData(tex,0,0);
    return surface;
  }

  function paint(canvas,q,state,fast=false) {
    const w=canvas.clientWidth, h=canvas.clientHeight;
    if (w<28 || h<28) return;
    const dpr=Math.min(2,Math.max(1,window.devicePixelRatio)), c=canvas.getContext("2d");
    canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);
    c.scale(dpr,dpr);
    const prof=profile(q,state), pitch=state.pitch*rad, roll=state.roll*rad;
    const cp=Math.cos(pitch), sp=Math.sin(pitch), cr=Math.cos(roll), sr=Math.sin(roll);
    const margin=state.iso<9 ? 2.8:2.42;
    const compare=state.compare&&(state.field==="left"||state.field==="total");
    const scale=Math.min((w-18)/2/(margin+prof.half*Math.abs(cp*cr)),
      (h-(compare?45:18))/2/(margin+prof.half*Math.abs(cp*sr)));
    const cx=w/2,cy=h/2;
    const position=(x,y=0,z=0)=>[cx+scale*((cp*x-sp*z)*cr-y*sr),cy+scale*((cp*x-sp*z)*sr+y*cr)];
    const left=position(-prof.half),right=position(prof.half);
    function path(pts,color,width=1,dash=[]) {
      c.beginPath();c.setLineDash(dash);c.strokeStyle=color;c.lineWidth=width;
      pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();c.setLineDash([]);
    }
    function glow(x,y,r,color) {
      const g=c.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,color);g.addColorStop(1,"rgba(17,27,45,0)");
      c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
    }
    function circle(x,y,r,fill,stroke) {
      c.beginPath();c.arc(x,y,r,0,tau);
      if (fill) {c.fillStyle=fill;c.fill();}
      if (stroke) {c.strokeStyle=stroke;c.stroke();}
    }
    const midX=clamp(cx,0,w);
    glow(midX,cy,w*.52,"#183958");
    for (let i=cx%25;i<w;i+=25) for (let j=cy%25;j<h;j+=25) {
      c.fillStyle="#9fbbdb2f";c.fillRect(i,j,1.15,1.15);
    }
    path([position(-prof.extent),position(prof.extent)],"#7da8cd66",1,[4,6]);
    // In the plane x=0 the two nuclei are equidistant.
    const divider=Array.from({length:97},(_,i)=>position(0,2.21*Math.cos(tau*i/96),2.21*Math.sin(tau*i/96)));
    if (state.field==="left") {
      path(divider,"#97c4ed66",1,[3,5]);
      c.fillStyle="#61a8ff08";c.fill();
    }
    const rawScale=Math.min(fast?38:110,scale*(fast ? .55:Math.max(1.4,dpr)));
    const img=raster(prof,pitch,roll,rawScale,fast);
    c.save();c.translate(cx,cy);c.rotate(roll);
    c.imageSmoothingQuality="high";
    const width=img.width*scale/rawScale, height=img.height*scale/rawScale;
    c.drawImage(img,-width/2,-height/2,width,height);c.restore();
    if (state.field==="left") {
      path(divider.slice(sp>0?0:48,sp>0?49:97),"#bbdafa60",1,[4,4]);
    }
    const a=position(-prof.half-1.0),b=position(prof.half+1.0);
    path([a,b],"#d4e4ff88",.85,[2,5]);
    const nr=clamp(scale*.121,3.8,9);
    for (const [i,[x,y]] of [left,right].entries()) {
      const warm=state.field==="left" && !i;
      glow(x,y,nr*3.6,warm?"#f8853e95":"#259ef98c");
      circle(x,y,nr+2.2,"#1020338c","#ecf9ff88");
      const g=c.createRadialGradient(x-nr*.25,y-nr*.37,.1,x,y,nr);
      g.addColorStop(0,"#fffcf7");g.addColorStop(.42,"#ffe8c6");g.addColorStop(1,"#fd9264");
      circle(x,y,nr,g,"#ffe6bec0");
    }
    const font='"Cascadia Mono", Consolas, "Microsoft YaHei", sans-serif';
    c.font="500 11px "+font;
    const small=w<425, base=h-11;
    const bar=clamp(.5/QElectron.BOHR*scale,4,w*.3);
    path([[7,base-3],[7,base+2],[7,base],[7+bar,base],[7+bar,base-3],[7+bar,base+2]],"#adbfda",1.15);
    c.textAlign="left";c.fillStyle="#b2c5de";
    c.fillText("0.5 Å",7,base-9);
    c.textAlign="right";
    c.fillText((small?"":"R  ")+fixed(state.r,3)+" Å",w-6,base);
    if (compare) {
      const same=state.field==="total"||state.method==="rhf" ? .5:q.fci.same;
      c.textAlign="left";c.font="bold 13px "+font;c.fillStyle=state.method==="rhf"?"#ffb28c":"#71e0c6";
      c.fillText(state.method.toUpperCase(),7,18);
      c.textAlign="right";c.fillStyle="#c4d3ea";c.font="500 12px "+font;
      c.fillText((state.field==="left"?"同侧 ":"左侧 ")+fixed(same*100,2)+"%",w-7,18);
    } else if (!small) {
      const text=prof.spec.orbital?"|ψ|²":"p";
      c.fillText(text+" = "+fixed(state.iso/1000,3)+" a₀⁻³",w-6,16);
    }
    canvas.setAttribute("aria-label","氢分子 "+prof.spec.tag+" 三维等值面，核间距 "+fixed(state.r,3)+" 埃");
  }
  function bind(canvas,change,reset) {
    let last=null;
    canvas.onpointerdown=e=>{
      if (e.button!==0) return;
      canvas.setPointerCapture(e.pointerId); last=[e.clientX,e.clientY];
    };
    canvas.onpointermove=e=>{
      if (!last || !canvas.hasPointerCapture(e.pointerId)) return;
      change((e.clientX-last[0])*.36,(e.clientY-last[1])*.29,true);
      last=[e.clientX,e.clientY];
    };
    canvas.onlostpointercapture=()=>{ last=null; change(0,0,false); };
    canvas.ondblclick=reset;
    canvas.onkeydown=e=>{
      const deltas={ArrowLeft:[-6,0],ArrowRight:[6,0],ArrowUp:[0,-4],ArrowDown:[0,4]};
      if (deltas[e.key]) {e.preventDefault(); change(...deltas[e.key],false);}
      else if (e.key==="Home") { e.preventDefault(); reset(); }
    };
  }
  return {paint,bind};
})();
