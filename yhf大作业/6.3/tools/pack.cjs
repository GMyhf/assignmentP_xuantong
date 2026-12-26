"use strict";

// Bundle the same local JS/CSS, without a runtime fetch or a bundler dependency.
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const load=name=>fs.readFileSync(path.join(root,name),"utf8").replace(/\r\n/g,"\n");
const page=load("index.html")
  .replace(/<link rel="stylesheet" href="(ui\/[a-z-]+\.css)">/g,(_,file)=>
    "<style>\n"+load(file)+"\n</style>")
  .replace(/<script src="((?:models|ui)\/[a-z-]+\.js)"><\/script>/g,(_,file)=>{
    const text=load(file);
    if (/<\/script/i.test(text)) throw Error("Unexpected closing tag in "+file);
    return "<script>\n"+text+"\n</script>";
  });
if (/<script\s+src=|<link\s+rel="stylesheet"/i.test(page)) throw Error("Unresolved dependency");
if (process.argv.includes("--check")) {
  if (page!==load("portable.html")) throw Error("Run node tools/pack.cjs to synchronize the single file.");
  console.log("portable.html matches its source.");
} else {
  fs.writeFileSync(path.join(root,"portable.html"),page);
  console.log("portable.html",Buffer.byteLength(page),"bytes");
}
