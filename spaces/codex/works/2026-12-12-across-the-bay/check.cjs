// Run with Node. The player only needs index.html.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const html = fs.readFileSync(path.join(__dirname,"index.html"),"utf8");
const scripts = [...html.matchAll(/<script id="(\w+)">([\s\S]*?)<\/script>/g)];
assert.equal(scripts.length,3);
for (const [,id,code] of scripts) new Function(code);
const Mail = new Function(scripts.find(s=>s[1]==="mail")[2]+"\nreturn Mail;")();
const data = {
  title: "对岸来信", author:"codex", date:"2026-12-12",
  order: ["西岸 June", "东岸 Robin"],
  rule: "每个数字都报对岸正文和计数句中相应汉字的出现次数。引号和数字里的字也算。2 写作两。状态按西、东两封信的顺序各写一组，组内依 keys 排列。",
  crossings: []
};
const han = "〇一两三四五六七八九";
const letters = (s,m) => [m.read(s,0),m.read(s,1)];
function literal(s,m) {
  const pair = letters(s,m);
  return pair.reverse().map(text=>m.keys.map(key=>[...text].filter(c=>c===key).length).join("")).join("");
}

// Any fixed character appears at least once (in quotes) and at most twice.
// Three extra spaces at most, each a single character. Test the full 1..5 box,
// including out-of-range guesses, and count the actual strings, not the cache.
function solutions(m) {
  const found=[];
  for (let i=0;i<5**(2*m.n);i++) {
    const s=Array.from(i.toString(5).padStart(2*m.n,"0"),d=>Number(d)+1).join("");
    const counted=literal(s,m);
    assert.match(counted,/^[1-5]+$/);
    assert.equal(counted,m.sync(s));
    if (counted===s) found.push(s);
  }
  assert.deepEqual(found,m.inspect().answers);
  return found;
}

// Explore moves in either mode. Reverse only the single edits to check that a
// hint can still take the player home after any sequence of simultaneous edits.
function explore(m,starts,answers) {
  const back=new Map(), queue=[];
  function visit(s) {
    if (!back.has(s)) {back.set(s,[]);queue.push(s)}
  }
  for (const start of starts) visit(start);
  for (let k=0;k<queue.length;k++) {
    const s=queue[k], both=literal(s,m);
    visit(both);
    for(let j=0;j<s.length;j++) {
      if (s[j]===both[j]) continue;
      const next=s.slice(0,j)+both[j]+s.slice(j+1);
      assert.equal(m.amend(s,j),next);
      visit(next);back.get(next).push(s);
    }
  }
  if (!answers.length) {
    assert.equal(m.hint(m.initial),null);
    return queue;
  }
  const goal=answers.filter(s=>back.has(s)), d=new Map(goal.map(s=>[s,0]));
  for(let i=0;i<goal.length;i++) {
    const s=goal[i];
    for (const prev of back.get(s)) {
      if (!d.has(prev)) {d.set(prev,d.get(s)+1);goal.push(prev)}
    }
  }
  assert.equal(d.size,queue.length,"a reachable state has no single-edit solution");
  for (const start of starts) {
    let s=start;
    for(let n=d.get(s);n>0;n--) {
      const {first,length}=m.hint(s);
      assert.equal(length,n);
      s=m.amend(s,first);
      assert.equal(d.get(s),n-1);
    }
    assert.ok(answers.includes(s));
  }
  return queue;
}
let unrevised=[];
const expected = [2,2,3,1,0,1];
for(let i=0;i<=5;i++) {
  const m=Mail.sheet(Math.min(i,4),i===5);
  assert.equal(m.keys.join(""),han.slice(1,m.n+1));
  const a=solutions(m);
  assert.equal(a.length,expected[i]);
  const starts=i===5?unrevised:[m.initial];
  const all=explore(m,starts,a);
  if (i===4) unrevised=all;
  let state=m.initial;
  const sequence=[];
  while(!sequence.includes(state)) {
    sequence.push(state);
    state=literal(state,m);
  }
  sequence.push(state);
  data.crossings.push({
    name:m.title+(i===5?"（添字后）":""), keys:m.keys.join(""), drafts:letters(m.initial,m),
    simultaneousFromDraftUntilRepeat:sequence,
    solutions:a.map(s=>({state:s,letters:letters(s,m)}))
  });
  console.log(m.title,i===5?"添字后":"",a.join(" / ")||"无解","· 探索",all.length,"种状态");
}
assert.deepEqual(data.crossings[4].simultaneousFromDraftUntilRepeat,["2121","2222","1313","2121"]);
const file=path.join(__dirname,"letters.json");
if(process.argv.includes("--write")) fs.writeFileSync(file,JSON.stringify(data,null,2)+"\n");
assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),data);
console.log("正文逐字计数、候选穷举、改信路径与 letters.json 一致。");
