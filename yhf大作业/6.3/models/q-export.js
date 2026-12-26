/* Reproducible data products. Atomic units for the cube and electronic matrices. */
const QExport = (() => {
  "use strict";
  const E = typeof module === "undefined" ? QElectron : require("./q-electron.js");
  const N = typeof module === "undefined" ? QNuclear : require("./q-nuclear.js");
  const {EV,CM,BOHR}=E;
  function field(q,display,method) {
    if (display==="g" || display==="u") {
      const orbital=E.orbitals(q).find(x=>x.sym===(display==="g"?0:1));
      return {coeff:orbital.coeff,orbital,tag:display==="g"?"FCI_sigma_g":"FCI_sigma_u"};
    }
    const kind=display==="ion"?"ion":method;
    return {coeff:E.density(q,kind,display==="left"),tag:kind+"_"+display};
  }
  function csv(header,rows) {
    return "\uFEFF"+[header,...rows].map(row=>row.map(x=>typeof x==="number"?
      String(Number(x.toPrecision(14))):'"'+String(x).replaceAll('"','""')+'"').join(",")).join("\r\n")+"\r\n";
  }
  function curves(p) {
    if (p.neutral) return csv(["model","isotope","R_bohr","R_angstrom","U_BO_Eh","U_BO_ion_Eh",
      "K_neutral","K_ion","U_effective_Eh","U_ion_effective_Eh","mu_me"],p.rows.map(r=>[
      p.key,p.id,r.r,r.r*BOHR,r.bo,r.ionBO,r.k,r.kIon,r.neutral,r.ion,p.mu]));
    return csv(["basis","R_bohr","R_angstrom","E_RHF_Eh","E_UHF_Eh","E_FCI_Eh","E_ion_Eh","E_H_Eh",
      "UHF_S2","P_same_RHF","P_same_UHF","P_same_FCI","n_sigma_g","n_sigma_u","RHF_stability_dE_dt_Eh",
      "FCI_residual_Eh","SCF_residual_Eh"],p.rows.map(r=>[p.key,r.r,r.r*BOHR,r.rhf,r.uhf,r.fci,r.ion,r.atom,
        r.s2,.5,r.uhfSame,r.same,r.sigmaG,r.sigmaU,r.slope,r.ciResidual,r.scfResidual]));
  }
  function levels(systems) {
    const rows=[];
    for (const s of Object.values(systems)) for (const {field,states,h,gap} of [s.neutral,s.ion]) {
      for (const v of states) rows.push([s.key,s.id,field,h.intervals,h.mu,v.v,v.e,v.fine,v.coarse,(v.e-states[0].e)*CM,
        v.mean*BOHR,v.sigma*BOHR,v.nodes,v.residual,gap,field!=="ion"?s.ref.gap:""]);
    }
    return csv(["basis","isotope","surface","intervals","reduced_mass_me","v","E_Richardson_Eh","E_fine_Eh",
      "E_coarse_Eh","T_cm-1","mean_R_A","sd_R_A","nodes","residual_fine_Eh","gap01_cm-1","experiment01_J0_cm-1"],rows);
  }
  function lines(fc) {
    const s=fc.system;
    return csv(["basis","isotope","v_initial","v_ion","binding_eV","amplitude","factor","captured","Wacks_1964_Morse"],
      fc.lines.map(v=>[s.key,s.id,fc.initial,v.v,v.ev,v.amplitude,v.weight,fc.captured,
        fc.initial===0 ? (s.ref.wacks[v.v]??"") : ""]));
  }
  function wave(fc,v,fs) {
    const {neutral,ion}=fc.system, {xs,step}=neutral.h, packet=N.packet(fc,fs);
    return csv(["R_bohr","R_A","v_initial","v_ion","chi_initial_bohr^-0.5","chi_ion_bohr^-0.5","time_fs","P_packet_bohr^-1"],
      Array.from(xs,(r,i)=>[r,r*BOHR,fc.initial,v,neutral.states[fc.initial].psi[i]/Math.sqrt(step),
        ion.states[v].psi[i]/Math.sqrt(step),fs,packet.probability[i]/step]));
  }
  function dynamics(fc,stop=240,step=.25) {
    if (!Number.isFinite(stop)||!Number.isFinite(step)||stop<0||step<=0||stop/step>100000) {
      throw new RangeError("时间网格无效");
    }
    const rows=[];
    for (let i=0;i<=Math.round(stop/step);i++) {
      const w=N.packet(fc,i*step);
      rows.push([w.fs,w.survival,w.mean*BOHR,w.sigma*BOHR,w.sum,fc.captured]);
    }
    return csv(["time_fs","return_probability","mean_R_A","sd_R_A","packet_norm","captured"],rows);
  }
  function matrix(q) {
    const {n,r,h,g,labels,u,ao}=q.data, list=q.fci.space;
    return JSON.stringify({
      basis:q.data.key,R_bohr:r,unit:"hartree",ordering:"row-major, zero-based, (ij|kl)",
      ao:ao.ao.map(x=>x.label),S:[...ao.S],T:[...ao.T],V:[...ao.V],left:[...ao.L],eri:[...ao.eri],
      orthogonal:{n,U:[...u],h:[...h],eri:[...g],reflection_bits:labels},
      rhf:q.rhf.history,uhf:{alpha:[...q.uhf.a],beta:[...q.uhf.b],S2:q.uhf.s2},
      fci:{dimension:list.length,pairs:list,H_electronic:[...q.fci.matrix],ground:[...q.fci.ground],
        nuclear:1/r,energy:q.fci.energy,conditional_P_left:q.fci.same}
    },null,2);
  }
  // Gaussian cube, positive grid counts and coordinates in bohr.
  // A simple scalar field has two positive atom entries even for a signed
  // orbital. The first two lines record its normalisation and basis.
  function cube(q,display,method,spacing=.18) {
    if (!(spacing>=.1 && spacing<=1)) throw new RangeError("体数据步长超出范围");
    const spec=field(q,display,method), sample=E.sampler(q,spec.coeff);
    const r=q.data.r, side=5.4;
    const hx=Math.ceil((side+r/2)/spacing), hy=Math.ceil(side/spacing);
    const nx=2*hx+1, ny=2*hy+1;
    const num=x=>x.toFixed(7).padStart(14), int=x=>String(x).padStart(5);
    const a=["XiweiLab H2 "+E.sets[q.data.key].label+" "+spec.tag,
      spec.orbital?"Signed natural orbital, bohr^(-3/2)":"Probability per electron, bohr^(-3)",
      int(2)+num(-hx*spacing)+num(-hy*spacing)+num(-hy*spacing),
      int(nx)+num(spacing)+num(0)+num(0),int(ny)+num(0)+num(spacing)+num(0),int(ny)+num(0)+num(0)+num(spacing)];
    for (const x of [-r/2,r/2]) a.push(int(1)+num(1)+num(x)+num(0)+num(0));
    for (let i=-hx;i<=hx;i++) for (let j=-hy;j<=hy;j++) {
      let row="";
      for (let k=-hy;k<=hy;k++) {
        const v=sample(i*spacing,j*spacing,k*spacing);
        row+=" "+v.toExponential(6).replace("e","E");
        if ((k+hy+1)%6===0 || k===hy) { a.push(row); row=""; }
      }
    }
    return a.join("\n")+"\n";
  }
  return {field,csv,curves,levels,lines,wave,dynamics,matrix,cube};
})();
if (typeof module !== "undefined") module.exports = QExport;
