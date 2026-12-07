"use strict";
// A frame is an array of [x, y] pairs in the same order as the three source bodies.
const Camera = (() => {
  const ticksPerPeriod=36, samplesPerTick=10, samples=ticksPerPeriod*samplesPerTick;
  function slopes(state, bodies, g) {
    const output=Array(state.length).fill(0);
    for(let i=0;i<bodies.length;i++) {
      const a=4*i;
      output[a]=state[a+2]; output[a+1]=state[a+3];
      for(let j=0;j<bodies.length;j++) {
        if(j===i)continue;
        const b=4*j, dx=state[b]-state[a],dy=state[b+1]-state[a+1];
        const weight=g*bodies[j].mass/(dx*dx+dy*dy)**1.5;
        output[a+2]+=weight*dx; output[a+3]+=weight*dy;
      }
    }
    return output;
  }
  function advance(state,h,bodies,g) {
    const shift=(s,k)=>state.map((v,i)=>v+s*k[i]);
    const a=slopes(state,bodies,g),b=slopes(shift(h/2,a),bodies,g);
    const c=slopes(shift(h/2,b),bodies,g),d=slopes(shift(h,c),bodies,g);
    return state.map((v,i)=>v+h*(a[i]+2*b[i]+2*c[i]+d[i])/6);
  }
  const positions=s=>[0,4,8].map(i=>[s[i],s[i+1]]);
  function expose(orbit,substeps=8) {
    const {bodies,period,g}=orbit,h=period/(samples*substeps),frames=[];
    let state=bodies.flatMap(b=>[b.x,b.y,b.vx,b.vy]);
    for(let i=0;i<samples;i++){
      frames.push(positions(state));
      for(let j=0;j<substeps;j++)state=advance(state,h,bodies,g);
    }
    return {frames,end:positions(state)};
  }
  function frameAt(roll,tick) {
    const f=((tick*samplesPerTick)%samples+samples)%samples;
    const i=Math.floor(f),a=roll.frames[i],b=roll.frames[(i+1)%samples],u=f-i;
    return a.map((p,j)=>p.map((v,k)=>v+(b[j][k]-v)*u));
  }
  const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  const distance=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
  function compare(a,b) {
    const mismatch=order=>Math.max(...order.map((j,i)=>distance(a[i],b[j])));
    const sameBody=mismatch(permutations[0]);
    let best=sameBody,order=permutations[0];
    for(const p of permutations.slice(1)) {
      const error=mismatch(p);if(error<best){best=error;order=p;}
    }
    return {sameBody,unlabelled:best,order};
  }
  function strip(roll,orbit,start,gap) {
    const frames=Array.from({length:gap*samplesPerTick+1},(_,i)=>frameAt(roll,start+i/samplesPerTick));
    return {schema:"codex.shutter-strip.v1",source:orbit.source,orbit:orbit.id,
      period:orbit.period,positionUnit:"dimensionless",bodyOrder:orbit.bodies.map(b=>b.name),
      startPhase:start/ticksPerPeriod,shutterIntervalInPeriods:gap/ticksPerPeriod,
      frameSpacingInPeriods:1/samples,frames,endpointMatch:compare(frames[0],frames.at(-1))};
  }
  return {ticksPerPeriod,samples,expose,frameAt,compare,strip};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=Camera;
