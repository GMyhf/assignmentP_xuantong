/* Precomputed electronic integrals, live nuclear eigensolver. The table
   contains neither isotope-specific gaps nor Raman shifts. */
function makeQPrecision() {
  "use strict";
  const N = typeof module === "undefined" ? QNuclear : require("./q-nuclear.js");
  const source = typeof module === "undefined" ? QSurface : require("./q-surface.js");
  const labels={ecg:"ECG 定核",dboc:"ECG + 核修正"};
  const keys=Object.keys(labels);
  const isTable=key=>keys.includes(key);
  const point=source.stages.at(-1)[1];
  function check(table) {
    const grid=N.knots();
    if (table.r!==N.benchmark.r || table.rows.length!==grid.length) throw new RangeError("势能网格不匹配");
    for (let i=0;i<grid.length;i++) {
      const row=table.rows[i];
      if (row.length!==5 || !row.every(Number.isFinite) || Math.abs(row[0]-grid[i])>1e-9 ||
          row[3]<=0 || row[4]<=0 || row[3]>4 || row[4]>4) throw new RangeError("势能表第 "+(i+1)+" 行无效");
    }
  }
  check(source);
  // Nuclear coordinates are measured from the midpoint. For a gerade
  // electronic ground state the odd mass-asymmetry term has zero expectation.
  function potential(key,id) {
    if (!isTable(key) || !N.isotopologues.includes(id)) throw new RangeError("未知的势能或同位素");
    const mu=N.isotopes[id].mu, scale=key==="dboc" ? .5/mu : 0;
    const rows=source.rows.map(([r,bo,ionBO,k,kIon])=>({
      r,bo,ionBO,k,kIon,neutral:bo+k*scale,ion:ionBO+kIon*scale
    }));
    // Exact isolated H energy with the first-order recoil at dissociation.
    // The 1s sigma_g ion tends to an equally shared H + H+ state.
    return {key,id,mu,rows,lo:rows[0].r,hi:rows.at(-1).r,
      neutral:N.surface(rows,"neutral",-1+scale),
      ion:N.surface(rows,"ion",-.5+.5*scale)};
  }
  function system(key,id,intervals=1600) {
    return N.isotope(potential(key,id),id,intervals);
  }
  function systems(key) {
    return Object.fromEntries(N.isotopologues.map(id=>[id,system(key,id)]));
  }
  function errors(bo,ad) {
    if (bo.key!=="ecg" || ad.key!=="dboc" || bo.id!==ad.id) throw new RangeError("需要同一同位素的两种精度结果");
    const ref=bo.ref;
    const correction=ad.neutral.gap-bo.neutral.gap;
    return {bo:bo.neutral.gap-ref.bo,correction,delta:correction-ref.adiabatic,
      omitted:ref.bo+ref.adiabatic-ref.gap,total:ad.neutral.gap-ref.gap};
  }
  return {isTable,labels,keys,source,point,potential,system,systems,errors,check};
}
const QPrecision=makeQPrecision();
if (typeof module !== "undefined") module.exports=QPrecision;
