// A bot that plays like a careless person in a headset: it walks, jumps, grabs, throws, climbs, breaks things, changes size and hero, drowns
// and travels, at every frame rate and with long frames in between. After every frame the state of the world is checked. Runs inside the page.

/** Replaces the headset by one a script can move: H.head, H.pos, H.quat, H.grip, H.trig, H.move, H.snap, H.jump. */
export function headset() {
 window.V=(x=0,y=0,z=0)=>game.player.pos.clone().set(x,y,z); window.r2=(x)=>Math.round(x*100)/100;
 window.calm=()=>{game.perf.cars=0;for(const c of [...game.traffic.cars])game.props.remove(c.prop);game.traffic.cars.length=0;game.perf.people=0;for(const n of game.combat.npcs)n.gone=true;};
 // scripted headset
 window.vrOn=()=>{ window.H={head:V(0,1.585,0),pos:[V(-.25,1.1,-.3),V(.25,1.1,-.3)],quat:[null,null],grip:[0,0],trig:[0,0],move:{x:0,y:0},snap:0,jump:false}; const Q=game.player.headQuat.constructor; H.quat=[new Q(),new Q()];
  Object.defineProperty(game.vr,'active',{get:()=>true,configurable:true}); game.xrTime=0; 
  game.vr.poll=(st)=>{ const c=game.render.camera; c.position.copy(H.head); c.quaternion.identity(); for(let i=0;i<2;i++){const h=st.hands[i];h.tracked=true;h.pos.copy(H.pos[i]);h.quat.copy(H.quat[i]);h.grip=H.grip[i];h.trigger=H.trig[i];h.cast=H.trig[i]>.55;h.aim.set(0,0,-1).applyQuaternion(H.quat[i]);} st.move.x=H.move.x;st.move.y=H.move.y;st.snap=H.snap;H.snap=0;st.jump=H.jump;st.bothTriggers=H.trig[0]>.75&&H.trig[1]>.75;}; };
 vrOn();
}

/** Sets up window.step1(), which plays one frame. Everything found wrong is counted in window.F. The same seed always plays the same game. */
export const bot = ([seed,where])=>{ let s=seed; Math.random=()=>{s=(s+0x6d2b79f5)|0;let t=Math.imul(s^(s>>>15),s|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};
 game.world.worker=null; let fake=0; performance.now=()=>(fake+=.001); go(1); const P=game.player,R=Math.random; window.F={}; window.note=(k,d)=>{const f=F[k]??={n:0,ex:[]};f.n++;if(f.ex.length<4&&(f.n===1||R()<.2))f.ex.push([r2(game.time),d]);};
 window.B={t:0,act:null,plan:0,move:{x:0,y:0},hz:72,counts:[],stuck:0,pushT:0,p0:V(),penT:0,errT:[0,0],acts:{}}; 
 const PL=[[-20,.1,40],[690,0,50],[0,0,-2000],[2000,0,300]];
 if(where==='wild')game.travel(V(690,0,50));
 /** The closest thing he could lift. */
 const near=()=>{let b=null,bd=9;for(const p of game.props.near(P.pos,9)){if(p.type.mass>game.scaling.liftLimit||p.driven)continue;const d=p.pos.distanceTo(P.pos);if(d<bd){bd=d;b=p;}}return b;};
 // moves a hand towards a world point in tracking space
 const toLocal=(w)=>{const v=w.clone().sub(P.pos);v.applyAxisAngle(V(0,1,0),-P.yaw).divideScalar(game.scaling.rigScale);v.y=Math.max(.15,Math.min(2.1,v.y));const l=Math.hypot(v.x,v.z);if(l>.75){v.x*=.75/l;v.z*=.75/l;}return v;};
 const A={
  *walk(){B.move={x:R()*1.4-.7,y:R()<.8?1:-1};yield* wait(1+R()*2);},
  *sprint(){game.input.sprint=true;B.move={x:0,y:1};yield* wait(1.5+R()*2);game.input.sprint=true;yield;},
  *turn(){for(let i=0;i<1+R()*4;i++){H.snap=R()<.5?1:-1;yield* wait(.12);}},
  *jump(){H.jump=true;yield* wait(.05+R()*1.1);H.jump=false;yield* wait(.8);},
  *punch(){for(let k=0;k<3;k++){const i=R()<.5?0:1,a=H.pos[i].clone(),d=V((R()-.5)*.4,(R()-.3)*.5,-.6);let t=0;while(t<.13){t+=B.dt;H.pos[i].copy(a).addScaledVector(d,Math.min(1,t/.13));yield;}yield* wait(.1);H.pos[i].copy(a);yield* wait(.1);}},
  *grab(){const q=near();if(!q)return;const i=R()<.5?0:1,both=R()<.4;const to=q.pos.clone().sub(P.pos);P.yaw=Math.atan2(-to.x,-to.z);B.move={x:0,y:.6};let t=0;while(!q.gone&&t<2.5&&Math.hypot(q.pos.x-P.pos.x,q.pos.z-P.pos.z)>Math.max(q.type.half[0],q.type.half[2])+.5*game.scaling.scale){t+=B.dt;yield;}B.move={x:0,y:0};if(q.gone)return;for(const k of both?[0,1]:[i]){const T=toLocal(q.pos.clone().add(V((R()-.5)*.2,0,0)));for(let n=0;n<14;n++){H.pos[k].lerp(T,.3);yield;}H.grip[k]=1;yield* wait(.1);}
    if(game.interact.held(0)||game.interact.held(1))B.acts.grabbed=(B.acts.grabbed??0)+1; for(let n=0;n<30;n++){for(const k of both?[0,1]:[i])H.pos[k].lerp(V(k?.3:-.3,1.35,-.4),.12);yield;}B.move={x:0,y:R()<.5?1:0};yield* wait(R()*2);if(both&&R()<.5){H.grip[0]=0;yield* wait(.3);H.grip[0]=1;yield* wait(.2);} if(R()<.3)yield* A.turn(); if(R()<.7){let t=0;while(t<.16){t+=B.dt;for(const k of both?[0,1]:[i]){H.pos[k].z-=4*B.dt;H.pos[k].y+=1.5*B.dt;}yield;}}H.grip[0]=H.grip[1]=0;yield* wait(.3);},
  *folk(){if(game.scaling.power<.6)go(1);const n=game.combat.spawn(R()<.7?'thug':'brute',P.pos.x+3,P.pos.z+1,7);n.aware=1;const to=n.pos.clone().sub(P.pos);P.yaw=Math.atan2(-to.x,-to.z);yield* wait(.3);for(let k=0;k<40&&!game.interact.held(1);k++){H.pos[1].lerp(toLocal(n.pose.p[1]),.3);H.grip[1]=k%8<6?1:0;yield;}B.acts.folk=(B.acts.folk??0)+(game.interact.held(1)?.kind==='npc'?1:0);H.grip[1]=1;yield* wait(.8);let t=0;while(t<.16){t+=B.dt;H.pos[1].z-=4*B.dt;H.pos[1].y+=2*B.dt;yield;}H.grip[1]=0;yield* wait(1);},
  *slam(){let t=0;for(const k of [0,1])H.pos[k].set(k?.15:-.15,1.7,-.4);yield* wait(.15);while(t<.2){t+=B.dt;for(const k of [0,1])H.pos[k].y-=6.5*B.dt;yield;}yield* wait(.2);},
  *clap(){let x=.5;H.pos[0].set(-x,1.3,-.4);H.pos[1].set(x,1.3,-.4);yield* wait(.2);while(x>.04){x-=3.5*B.dt;H.pos[0].x=-Math.max(.04,x);H.pos[1].x=Math.max(.04,x);yield;}yield* wait(.2);},
  *size(){H.trig=[1,1];yield* wait(.7);H.trig=[0,0];yield* wait(3);},
  *climb(){const S=game.city.structures.filter(s=>s.spec.kind==='building'&&s.top>2&&Math.hypot(s.spec.x-P.pos.x,s.spec.z-P.pos.z)<90)[0];if(!S||game.scaling.power<.6)return;P.teleport(S.spec.x,game.ground.heightAt(S.spec.x,S.spec.z+S.d/2+.7)+.1,S.spec.z+S.d/2+game.scaling.radius+.15);P.yaw=0;yield* wait(.3);for(let r=0;r<6;r++){const i=r%2;H.pos[i].set(i?.2:-.2,1.75,-.35);yield* wait(.08);H.grip[i]=1;yield;H.grip[1-i]=0;for(let n=0;n<14;n++){H.pos[i].y-=.06;yield;}}B.acts.climb=Math.max(B.acts.climb??0,r2(P.pos.y));H.grip=[0,0];yield* wait(1.5);},
  *fight(){for(let k=0;k<3;k++)if(game.combat.npcs.length<18)game.combat.spawn(['thug','runner','brute','gunner','leaper'][Math.floor(R()*5)],P.pos.x+(R()-.5)*14,P.pos.z+(R()-.5)*14,7).aware=1;yield* wait(1);yield* A.punch();},
  *boom(){for(const p of game.props.near(P.pos,30))if(p.type.vehicle&&!p.gone){game.props.explode(p);break;}yield* wait(.5);},
  *break(){const L=[...game.destruct.near(P.pos,40)].filter(s=>s.spec.kind==='building');const s=L[Math.floor(R()*L.length)];if(s)for(let k=0;k<4;k++){game.destruct.damage(s,V(s.spec.x+(R()-.5)*s.w,s.spec.y+1.5,s.spec.z+s.d/2),V(0,0,-1),2.5,true);yield* wait(.15);}yield* wait(2);},
  *hero(){{const L=['green','red','blue','purple','steel','amber','pink','bone','ice'];game.settings.set('power',L[Math.floor(R()*L.length)]);};yield* wait(.2);},
  *down(){P.health=1;game.settings.set('response','peaceful');P.hurt(500,V(0,0,1));B.acts.down=(B.acts.down??0)+(P.downed>0?1:0);yield* wait(3);},
  *travel(){if(R()<.5)return;const p=PL[Math.floor(R()*PL.length)];game.travel(V(...p));yield* wait(.5);},
  *slow(){game.input.slowmo=true;yield* wait(1.5);game.input.slowmo=true;yield* wait(.6);},
  *sea(){P.teleport(-430+R()*20,1,R()*300-150);P.yaw=R()*6;B.move={x:0,y:1};yield* wait(3);} };
 const wait=function*(t){while(t>0){t-=B.dt;yield;}}; const W=['walk','walk','sprint','turn','jump','jump','punch','punch','grab','grab','grab','grab','folk','folk','slam','clap','size','climb','fight','boom','break','hero','down','travel','slow','sea'];
 const Tm=new Map();
 window.step1=()=>{ if(B.t>B.hzT||!B.hzT){B.hz=[36,72,72,90,120][Math.floor(R()*5)];B.hzT=B.t+3;} B.dt=R()<.01?.1:1/B.hz*(.9+R()*.2); B.t+=B.dt;
  if(!B.act){const k=W[Math.floor(R()*W.length)];B.name=k;B.acts[k]=(B.acts[k]??0)+1;B.act=A[k]();} try{if(B.act.next().done){B.act=null;B.move={x:0,y:0};H.grip=[0,0];H.trig=[0,0];H.jump=false;H.pos[0].set(-.25,1.1,-.3);H.pos[1].set(.25,1.1,-.3);}}catch(e){note('bot '+B.name,String(e.stack).replace(/http\S*assets./g,"").slice(0,900));B.act=null;}
  H.move.x=B.move.x;H.move.y=B.move.y; const y0=P.pos.clone();
  try{game.update(B.dt);}catch(e){note('THROW',B.name+' '+String(e.stack).replace(/http\S*assets.[^:]*/g,'').slice(0,900));}
  const p=P.pos,fin=[p.x,p.y,p.z,P.vel.x,P.vel.y,P.vel.z,P.eye.x,P.eye.y].every(Number.isFinite); if(!fin){note('NaN player',B.name);P.teleport(0,.1,40);}
  if(P.vel.length()>240)note('fast player',[B.name,r2(P.vel.length())]);
  const gy=game.ground.heightAt(p.x,p.z); if(gy>-1&&p.y<gy-.35)B.ug=(B.ug??0)+B.dt;else B.ug=0;if(B.ug>.35)note('player under ground',[B.name,r2(p.y-gy),r2(p.x),r2(p.z)]);
  let deep=0,what=''; const col=P.col; game.phys.world.intersectionsWithShape({x:p.x,y:p.y+P.capsH/2,z:p.z},{x:0,y:0,z:0,w:1},col.shape,(c)=>{const o=game.phys.owners.get(c.handle);if(o&&['ground','structure','landmark','block'].includes(o.type)||(o?.type==='prop'&&!o.ref.held)){const k=col.contactCollider(c,0);if(k&&-k.distance>deep){deep=-k.distance;what=o.type+' '+(o.ref?.name??o.ref);}}return true;},undefined,undefined,col);
  if(deep>.3){B.penT+=B.dt;if(B.penT>.7&&!(P.jam>=1)){note('player inside '+what.split(' ')[0],[B.name,what,r2(deep)]);B.penT=-2;}}else B.penT=Math.max(0,B.penT); B.deep=Math.max(B.deep??0,deep);
  const m=Math.hypot(H.move.x,H.move.y); if(m>.5&&!P.climbing&&P.downed<=0&&!game.slowmo.on){B.pushT+=B.dt;if(B.pushT>1.2){if(Math.hypot(p.x-B.p0.x,p.z-B.p0.z)<.15){B.stuck++;note('pushing, not moving',[B.name,p.toArray().map(r2),r2(deep),what]);}B.pushT=0;B.p0.copy(p);}}else{B.pushT=0;B.p0.copy(p);}
  for(let i=0;i<2;i++){const h=game.interact.held(i);if(!h||h.kind==='hammer'){B.errT[i]=0;continue;}let t;try{t=h.body.translation();}catch(e){note('dead held body',h.kind);continue;}const hd=P.hands[i],e=h.local.clone().applyQuaternion(hd.quat).add(hd.world).distanceTo(V(t.x,t.y,t.z));if(e>1.5+h.local.length())B.errT[i]+=B.dt;else B.errT[i]=0;if(B.errT[i]>.8){note('held far from hand',[B.name,h.kind,h.ref.name,r2(e)]);B.errT[i]=-3;}}
  for(const r of game.ragdolls.list){let low=0;const by=game.ground.heightAt(r.bodies[0].translation().x,r.bodies[0].translation().z);for(const b of r.bodies){const t=b.worldCom();if(!Number.isFinite(t.y)){note('NaN ragdoll','');break;}const q=game.ground.heightAt(t.x,t.z);if(q>-1)low=Math.min(low,t.y-q);const v=b.linvel();if(Math.hypot(v.x,v.y,v.z)>112)note('ragdoll fast',[B.name,r2(Math.hypot(v.x,v.y,v.z))]);} const k=r;if(low<-.6){const c=(Tm.get(k)??0)+B.dt;Tm.set(k,c);if(c>.4){note('ragdoll bone under ground',[r2(low),r2(by)]);Tm.set(k,-5);}}if(r.npc.t>13&&r.age>16&&game.interact.held(0)?.ref!==r.npc&&game.interact.held(1)?.ref!==r.npc){note('ragdoll never ends',[r.npc.state,r.reflex,r2(r.rest)]);r.age=0;}}
  for(const n of game.combat.npcs){const ny=game.ground.heightAt(n.pos.x,n.pos.z);if(!Number.isFinite(n.pos.x+n.pos.y))note('NaN npc',n.state);if(!n.down&&n.state!=='leap'&&!n.gone&&(n.pos.y<ny-.3||n.pos.y>ny+.3&&!n.high))note('npc off ground',[n.state,r2(n.pos.y-ny)]);}
  if((B.f=(B.f??0)+1)%36===0){let nan=0,b=0,dyn=0;game.phys.world.bodies.forEach(q=>{b++;const t=q.translation();if(!Number.isFinite(t.x+t.y+t.z))nan++;if(q.isDynamic())dyn++;});if(nan)note('NaN body',nan);let c=0;game.phys.world.colliders.forEach(()=>c++);B.counts.push([r2(B.t),b,dyn,c,game.phys.owners.size,game.phys.tracks.size,game.props.live.size,game.destruct.debris.length,game.ragdolls.list.length,game.combat.npcs.length,game.phys.world.impulseJoints.len()]);
   let hang=0,sunk=0;const ex=[];for(const q of game.props.live){if(!q.body||q.anchored||q.driven||q.held)continue;const t=q.body.translation(),gy=game.ground.cut(t.x,t.z);if(gy>-1&&t.y+q.type.half[1]<gy-.2&&(q._u=(q._u??0)+1)>2){sunk++;note(q.pos.distanceTo(p)<100?'prop under ground':'far prop under',[q.name,r2(t.y-gy),r2(q.pos.distanceTo(p)),q.body.isSleeping(),q.pos.toArray().map(r2)]);}if(q.body.isSleeping()){const lo=Math.hypot(...q.type.half);if(!game.phys.ray(t,{x:0,y:-1,z:0},lo+.4,0xffff,q.body)){let touch=0;for(let i=0;i<q.body.numColliders();i++)game.phys.world.contactPairsWith(q.body.collider(i),()=>touch++);if(!touch&&(q._h=(q._h??0)+1)>3)note(q.pos.distanceTo(p)<100?'prop hangs asleep':'far prop hangs',[q.name,r2(t.y-gy),r2(q.pos.distanceTo(p))]);}}}
   for(const d of game.destruct.debris)if(d.body.isSleeping()&&!d.held){const t=d.body.translation();if(!game.phys.ray(t,{x:0,y:-1,z:0},d.size+.6,0xffff,d.body)){let n=0;game.phys.world.contactPairsWith(d.body.collider(0),(c)=>game.phys.world.contactPair(d.body.collider(0),c,(m)=>n+=m.numContacts()));if(!n&&(d._h=(d._h??0)+1)>3)note('debris hangs asleep',[r2(d.size),r2(t.y),r2(d.age)]);};} }
 }; };
