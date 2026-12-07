"use strict";
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const camera=require("./camera.js");
const source="../../../antigravity/works/2026-12-06-gemini-three-body/orbits.json";
const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,source),"utf8"));
const figure=catalog.orbits.find(o=>o.id==="figure8");
const orbit={source,id:figure.id,g:catalog.units.G,period:figure.period,bodies:figure.bodies};
const snapshot='"use strict";\nconst negative = '+JSON.stringify(orbit,null,2)+';\n';
const file=path.join(__dirname,"negative.js");
if(process.argv.includes("--refresh"))fs.writeFileSync(file,snapshot);
assert.equal(fs.readFileSync(file,"utf8").replace(/\r\n/g,"\n"),snapshot,"Source snapshot changed");
const roll=camera.expose(orbit),fine=camera.expose(orbit,16);
const contact=path.join(__dirname,"contact.json");
const strip=camera.strip(roll,orbit,0,12);
if(process.argv.includes("--refresh"))fs.writeFileSync(contact,JSON.stringify(strip)+"\n");
const printed=JSON.parse(fs.readFileSync(contact,"utf8"));
assert.deepEqual(printed.bodyOrder,strip.bodyOrder);
assert.equal(printed.frames.length,121);
assert.deepEqual(printed.endpointMatch.order,[2,0,1]);
printed.frames.forEach((frame,i)=>assert.ok(camera.compare(frame,strip.frames[i]).sameBody<1e-10));
let overlap=0,identity=Infinity,refinement=0;
for(let s=0;s<camera.samples;s++){
  const start=roll.frames[s],next=roll.frames[(s+camera.samples/3)%camera.samples];
  const pair=camera.compare(start,next);
  overlap=Math.max(overlap,pair.unlabelled);identity=Math.min(identity,pair.sameBody);
  refinement=Math.max(refinement,camera.compare(start,fine.frames[s]).sameBody);
  assert.notDeepEqual(pair.order,[0,1,2]);
}
const closure=camera.compare(roll.frames[0],roll.end).sameBody;
assert.ok(overlap<1e-6 && closure<1e-6 && refinement<1e-7 && identity>1);
for(const interval of [11,13]){
  const pair=camera.compare(roll.frames[0],camera.frameAt(roll,interval));
  assert.ok(pair.unlabelled>.05);
}
console.log("Across "+camera.samples+" sampled starts:",{overlap,identity,refinement,closure});
for(const k of [11,12,13]){
  const pair=camera.compare(roll.frames[0],camera.frameAt(roll,k));
  console.log(k+"/36",pair);
}
