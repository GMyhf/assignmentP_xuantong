"use strict";

// An ideal tetrahedral embedding, for reading adjacency only. No energy model.
const Geometry = (() => {
  const vectors = [[1,1,1],[-1,-1,1],[1,-1,-1],[-1,1,-1]].map(v => v.map(x => x/Math.sqrt(3)));
  const d2 = (a,b) => (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
  function embed({graph,chain}) {
    const order = [];
    function visit(node,from,sign) {
      order.push({node,from,sign});
      const next = graph[node].filter(n=>n!==from).sort((a,b)=> Number(chain.includes(b))-Number(chain.includes(a)));
      for (const child of next) visit(child,node,-sign);
    }
    visit(chain[0],-1,-1);
    const points = Array(graph.length).fill(null);
    points[chain[0]] = [0,0,0];
    function place(i) {
      if (i===order.length) return true;
      const {node,from,sign} = order[i];
      const options = [];
      for (const v of vectors) {
        const p = v.map((x,j)=>points[from][j]+sign*x);
        let spread = 0, nearest = Infinity;
        points.forEach((q,k) => {
          if (q && k!==from) { const s = d2(p,q); spread+=s; nearest=Math.min(nearest,s); }
        });
        if (nearest > 0.9) options.push({p,spread,nearest});
      }
      options.sort((a,b)=> b.nearest-a.nearest || b.spread-a.spread);
      for (const {p} of options) {
        points[node]=p;
        if (place(i+1)) return true;
      }
      points[node]=null;
      return false;
    }
    if (!place(1)) throw new Error("无法给此结构构建四面体示意图。");
    const center = [0,1,2].map(k=>points.reduce((s,p)=>s+p[k],0)/points.length);
    return points.map(p=>p.map((x,k)=>x-center[k]));
  }

  // Rotate in camera coordinates. Orthographic projection omits the last component.
  function turn(points,yaw,pitch,roll=0) {
    const [c,s,a,b,u,v] = [Math.cos(yaw),Math.sin(yaw),Math.cos(pitch),Math.sin(pitch),Math.cos(roll),Math.sin(roll)];
    return points.map(([x,y,z])=>{
      const X=c*x+s*z, Z=c*z-s*x, Y=a*y-b*Z;
      return [X*u-Y*v,X*v+Y*u,b*y+a*Z];
    });
  }
  function extent(points,k) {
    const a=points.map(p=>p[k]);
    return Math.max(...a)-Math.min(...a);
  }
  function orientation(candidate) {
    const points = embed(candidate);
    let best = null, high = -Infinity;
    for (let i=0;i<200;i++) {
      const view = turn(points, i*2.3999632297, Math.asin((i+0.5)/100-1));
      let xy = 0, diff = 0;
      for (const [x,y] of view) { xy+=x*y; diff+=x*x-y*y; }
      // Put the long axis nearly horizontal, then discourage projected overlaps.
      const p = turn(view,0,0,-0.5*Math.atan2(2*xy,diff) - 0.10);
      let nearest = 2, score = 0;
      for (let j=0; j<p.length;j++) {
        for (let k=0;k<j;k++) {
          const r = Math.hypot(p[j][0]-p[k][0],p[j][1]-p[k][1]);
          nearest=Math.min(nearest,r);
          score-=Math.max(0,0.92-r)**2;
        }
      }
      const w = extent(p,0), h = extent(p,1);
      score += 3.5*nearest - 0.09*Math.abs(w-1.5*h) + 0.1*Math.min(1,extent(p,2));
      if (score>high) { best = p; high = score; }
    }
    return best;
  }
  return {embed, turn, orientation};
})();
if (typeof module !== "undefined") module.exports=Geometry;
