"use strict";

// Convert the repository's short, fixed Markdown report into printable A4 pages.
// Only the Markdown conventions used in docs/report.md are supported.
const path=require("node:path"),fs=require("node:fs");
const docs=path.resolve(__dirname,"../docs");
const imageData=file=>"data:image/png;base64,"+fs.readFileSync(path.join(docs,file)).toString("base64");
const text=fs.readFileSync(path.join(docs,"report.md"),"utf8").trim().replaceAll("\r\n","\n");
const names=["项目概览","量子化学 · 电子关联","量子化学 · 同位素","量子化学 · 核质量修正","量子化学 · 电离谱","量子化学 · 振动波包",
  "量子化学 · 拉曼指认","量子化学 · 配对验证","量子化学 · 补测与反例","反应动力学","有机谱学","相平衡","二维相场","误差与验证","复现与引用"];
const esc=s=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
function inline(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g,'<a target="_blank" rel="noreferrer" href="$2">$1</a>');
}
function block(s) {
  if (s.startsWith("# ")) return "<h1>"+inline(s.slice(2))+"</h1>";
  if (s.startsWith("## ")) return "<h2>"+inline(s.slice(3))+"</h2>";
  if (s.startsWith("> ")) return "<blockquote>"+inline(s.slice(2))+"</blockquote>";
  if (s.startsWith("- ")) return "<ul>"+s.split("\n").map(l=>"<li>"+inline(l.slice(2))+"</li>").join("")+"</ul>";
  if (s.startsWith("| ")) {
    const rows=s.split("\n").map(row=>row.split("|").slice(1,-1).map(cell=>cell.trim()));
    const row=(cells,tag)=>"<tr>"+cells.map(c=>`<${tag}>${inline(c)}</${tag}>`).join("")+"</tr>";
    return "<table><thead>"+row(rows[0],"th")+"</thead><tbody>"+rows.slice(2).map(c=>row(c,"td")).join("")+"</tbody></table>";
  }
  if (s.startsWith("![")) {
    const [,caption,file]=s.match(/^!\[([^\]]+)\]\((figures\/[a-z-]+\.png)\)$/);
    return `<figure><img src="${imageData(file)}" alt="${esc(caption)}"><figcaption>${esc(caption)}</figcaption></figure>`;
  }
  return "<p>"+inline(s)+"</p>";
}
const pages=text.split(/\n---\n/);
if (pages.length!==names.length) throw Error("章节数或分页位置有误。");
const papers=pages.map((page,i)=>{
  const parts=page.trim().split(/\n\n+/).map(block);
  if (i===0) parts.splice(1,0,'<div id="identity" hidden></div>');
  if (i===pages.length-1) parts.push('<p id="work-extra" hidden></p>');
  const style=i===0?"p1":i<9?"quantum q-page-"+(i+1):"p"+(i-7);
  return `<article class="paper ${style}">
    <header><span class="wordmark">析微 <i></i> 化学推断实验室</span><span>${names[i]}</span></header>
    <div class="copy">${parts.join("\n")}</div>
    <footer><span>XiweiLab　/　6.3</span><b>${String(i+1).padStart(2,"0")}　/　${pages.length}</b></footer></article>`;
}).join("\n");
const template=fs.readFileSync(path.join(__dirname,"report-template.html"),"utf8");
const readme=fs.readFileSync(path.join(docs,"../README.md"),"utf8").replaceAll("\r\n","\n");
const html=template.replace("<!--PAGES-->",()=>papers)
  .replace("/*README*/null",()=>JSON.stringify(readme).replaceAll("<","\\u003c"))
  .replace("/*SOURCE*/null",()=>JSON.stringify(text).replaceAll("<","\\u003c"));
// The submission source also works outside the project directory.
const refs=[];
const md=text.replace(/!\[([^\]]+)\]\((figures\/[a-z-]+\.png)\)/g,(_,caption,file)=>{
  const label="fig"+refs.length;
  refs.push("["+label+"]: "+imageData(file));
  return "!["+caption+"]["+label+"]";
})+"\n\n"+refs.join("\n")+"\n";
if (refs.length!==html.split("<figure>").length-1) throw Error("Figure count mismatch");
const check=process.argv.includes("--check");
for (const [name,contents] of [["docs/report.html",html],["output/XiweiLab-6.3.md",md]]) {
  const dest=path.resolve(docs,"..",name);
  if (check) {
    if (fs.readFileSync(dest,"utf8").replaceAll("\r\n","\n")!==contents.replaceAll("\r\n","\n"))
      throw Error("Run node tools/report.cjs to synchronize "+name);
  } else {
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,contents);
  }
  console.log(name,pages.length,"pages",refs.length,"images",Buffer.byteLength(contents),"bytes");
}
