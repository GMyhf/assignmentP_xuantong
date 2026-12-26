"use strict";
// A Blob worker keeps the file:// edition self-contained. It runs the same
// factories as Node and the interactive, single-geometry calculator.
const QRun = (() => {
  const jobs = new Map();
  const listeners = new Set();
  const notify = job=>{ for(const fn of listeners) fn(job); };
  function workerTask() {
    self.onmessage = e=>{
      const key=e.data, rs=QNuclear.knots(), rows=[];
      if (QPrecision.isTable(key)) {
        const series=QNuclear.isotopologues.map(id=>QPrecision.system(key,id));
        self.postMessage({series,point:QPrecision.point});
        return;
      }
      for (const r of rs) {
        rows.push(QElectron.compact(QElectron.solve(key,r)));
        if (rows.length%20===0) self.postMessage({progress:rows.length});
      }
      const p=QNuclear.potentials(key,rows);
      const series=QNuclear.isotopologues.map(id=>QNuclear.isotope(p,id));
      const point=QElectron.solve(key,QNuclear.benchmark.r).fci.energy;
      self.postMessage({rows,series,point});
    };
  }
  const source = "const QSurface="+JSON.stringify(QSurface)+";\n"+
    [makeQMath,makeQGaussian,makeQElectron,makeQNuclear,makeQPrecision]
    .map((fn,i)=>"const "+["QMath","QGaussian","QElectron","QNuclear","QPrecision"][i]+"=("+fn.toString()+")();")
    .join("\n")+"\n("+workerTask.toString()+")();";
  function accept(job,{rows,series,point}) {
    if (QPrecision.isTable(job.key)) {
      job.byIsotope=Object.fromEntries(series.map(sys=>[sys.id,QPrecision.potential(job.key,sys.id)]));
    } else job.p=QNuclear.potentials(job.key,rows);
    job.systems=Object.fromEntries(series.map(s=>[s.id,s]));
    job.point=point;
    job.progress=job.total;
    job.ready=true;
    notify(job);
  }
  // Some browsers disallow Blob workers in files. Yield after short chunks.
  function local(job) {
    const key=job.key, rs=QNuclear.knots(), rows=[];
    if (QPrecision.isTable(key)) {
      const series=[];
      function nextIsotope() {
        try {
          series.push(QPrecision.system(key,QNuclear.isotopologues[series.length]));
          if (series.length<QNuclear.isotopologues.length) setTimeout(nextIsotope,0);
          else accept(job,{series,point:QPrecision.point});
        } catch (e) { fail(job,e); }
      }
      setTimeout(nextIsotope,0);
      return;
    }
    function next() {
      try {
        const time=performance.now();
        while (rows.length<rs.length && performance.now()-time<18) {
          rows.push(QElectron.compact(QElectron.solve(key,rs[rows.length])));
        }
        job.progress=rows.length;
        if (rows.length<rs.length) {
          notify(job);
          setTimeout(next,0);
          return;
        }
        const p=QNuclear.potentials(key,rows), series=[];
        function finish() {
          try {
            series.push(QNuclear.isotope(p,QNuclear.isotopologues[series.length]));
            if (series.length<3) setTimeout(finish,0);
            else accept(job,{rows,series,point:QElectron.solve(key,QNuclear.benchmark.r).fci.energy});
          } catch (e) { fail(job,e); }
        }
        setTimeout(finish,0);
      } catch (e) { fail(job,e); }
    }
    setTimeout(next,0);
  }
  function fail(job,e) {
    job.error=e.message;
    notify(job);
  }
  function request(key) {
    if (jobs.has(key)) return jobs.get(key);
    const job={key,ready:false,progress:0,total:QNuclear.knots().length};
    jobs.set(key,job);
    try {
      const url=URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
      let worker;
      try { worker=new Worker(url); } finally { URL.revokeObjectURL(url); }
      worker.onmessage=e=>{
        if (e.data.series) {
          worker.terminate();
          try { accept(job,e.data); } catch (err) { fail(job,err); }
        } else { job.progress=e.data.progress; notify(job); }
      };
      worker.onerror=e=>{e.preventDefault();worker.terminate();local(job);};
      worker.postMessage(key);
    } catch { local(job); }
    return job;
  }
  function subscribe(fn) { listeners.add(fn); return ()=>listeners.delete(fn); }
  function ready(key) {
    const job=request(key);
    if (job.ready) return Promise.resolve();
    if (job.error) return Promise.reject(new Error(job.error));
    return new Promise((resolve,reject)=>{
      const unsubscribe=subscribe(current=>{
        if (current!==job || (!job.ready && !job.error)) return;
        unsubscribe();
        if (job.error) reject(new Error(job.error));
        else resolve();
      });
    });
  }
  return {request,subscribe,ready,get:key=>jobs.get(key)};
})();
