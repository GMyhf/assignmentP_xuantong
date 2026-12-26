"use strict";

// A reproducible unknown-sample exercise with ideal spectra. The target never
// enters the inference function; it is consulted only for simulated observations.
const UnknownSample = (() => {
  const S=typeof module==="object"?require("./spectroscopy.js"):Spectroscopy;
  const experiments=[
    {key:"carbon",name:"¹³C 总峰数",read:["peaks"]},
    {key:"dept90",name:"DEPT-90",read:["dept90"]},
    {key:"dept135",name:"DEPT-135",read:["positive","negative"]}
  ];
  function make(library,seed) {
    if (!library.length || !Number.isInteger(seed) || seed<1 || seed>9999) throw RangeError("样品编号须在 1 到 9999 之间。");
    const target=library[(Math.imul(seed,2654435761)>>>0)%library.length];
    const evidence={peaks:null,dept90:null,positive:null,negative:null,links:{},allowMissingQuaternary:false};
    const history=[];
    let matches=library.slice();
    function query(key) {
      if (matches.length===1) throw Error("已经唯一确定。");
      const experiment=experiments.find(e=>e.key===key);
      let name,answer;
      if (experiment) {
        if (evidence[experiment.read[0]]!==null) throw Error("已有该读数。");
        name=experiment.name;
        for (const k of experiment.read) evidence[k]=target[k];
        answer=key==="dept135"?`正 ${target.positive}，负 ${target.negative}`:`${target[experiment.read[0]]} 组`;
      } else {
        if (!S.bestFragments(matches).some(f=>f.key===key)) throw Error("片段不适用或已经确认。");
        name=S.fragmentLabel(key);
        evidence.links[key]=target.fragments.has(key);
        answer=evidence.links[key]?"有":"无";
      }
      const before=matches.length;
      matches=S.diagnose(library,evidence).matches;
      history.push({name,answer,before,after:matches.length});
      return status();
    }
    function status() {
      const finished=matches.length===1;
      const available=finished?[]:experiments.filter(e=>evidence[e.read[0]]===null);
      const paths=S.bestFragments(matches);
      const plan=S.decisionTree(matches);
      const best=S.nextExperiments(matches,evidence)[0];
      const tip=best && best.worst<=(paths[0]?.worst??Infinity)?
        {name:best.name,worst:best.worst}:
        paths.length?{name:S.fragmentLabel(paths[0].key),worst:paths[0].worst}:null;
      return {matches:matches.slice(),evidence:structuredClone(evidence),history:structuredClone(history),
        available,paths,finished,depth:plan?.depth,tip};
    }
    return {status,query};
  }
  return {make};
})();
if(typeof module==="object") module.exports=UnknownSample;
