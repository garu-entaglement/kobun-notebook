// FSRS-6 binary day-resolution adaptation, formulas/defaults: https://open-spaced-repetition.github.io/ts-fsrs/guide/model/fsrs-6
// Exam, mastery and importance are local policies.
const NN=(function engine(){
 const W=[.212,1.2931,2.3065,8.2956,6.4133,.8334,3.0194,.001,1.8722,.1666,.796,1.4835,.0614,.2629,1.6483,.6014,1.8729,.5425,.0912,.0658,.1542];
 const clamp=(x,a,b)=>Math.min(b,Math.max(a,x)),F=.9**(-1/W[20])-1;
 const dayNum=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)?Math.floor(Date.parse(s+"T00:00:00Z")/86400000):NaN;
 const iso=d=>new Date(d*86400000).toISOString().slice(0,10);
 const dates=v=>Array.isArray(v)?[...new Set(v.filter(s=>Number.isFinite(dayNum(s))&&iso(dayNum(s))===s))].sort().slice(0,30):[];
 const gap=(d,v)=>Math.min(Infinity,...dates(v).map(dayNum).filter(x=>x>=d).map(x=>x-d));
 const target=(d,v,w=.5)=>Math.min(.95,(gap(d,v)<=14 ? .94 : gap(d,v)<=35 ? .92 : .90)+(w>=.9 ? .01 : 0));
 const interval=(s,r)=>clamp(Math.round(s/F*(r**(-1/W[20])-1)),1,36500);
 const valid=p=>!!(p&&Number.isFinite(p.S)&&p.S>=.001&&p.S<=36500&&Number.isFinite(p.D)&&p.D>=1&&p.D<=10&&Number.isInteger(p.last)&&Number.isInteger(p.due)&&typeof p.ok==="boolean");
 const R=(p,d)=>valid(p)?(1+F*Math.max(0,d-p.last)/p.S)**(-W[20]):0;
 function clean(p){return valid(p)?{S:p.S,D:p.D,last:p.last,due:p.due,ok:p.ok,days:clamp(Math.floor(Number(p.days)||0),0,100000),qualified:p.qualified===true,velocity:Number.isFinite(p.velocity)?clamp(p.velocity,0,1):.5,slow:clamp(Math.floor(Number(p.slow)||0),0,2),speedN:clamp(Math.floor(Number(p.speedN)||0),0,100000)}:undefined}
 function modes(v){const out={};for(const k of ["choice","recall","written"]){const p=clean(v?.[k]);if(p)out[k]=p}return out}
 function timingData(v){const out={};if(v&&typeof v==="object")for(const k of Object.keys(v).slice(0,120)){if(/^(choice|recall|written|common)[-:0-9a-z]*$/.test(k)&&Array.isArray(v[k]))out[k]=v[k].filter(n=>Number.isFinite(n)&&n>=150&&n<=120000).slice(-100)}return out}
 function timing(db,k,ms,ok){if(!ok||!Number.isFinite(ms)||ms<150||ms>120000)return null;db.nnTiming??={};const a=(Array.isArray(db.nnTiming[k])?db.nnTiming[k]:[]).filter(n=>Number.isFinite(n)&&n>=150&&n<=120000).slice(-99),b=[...a].sort((x,y)=>x-y);const median=b.length?(b[Math.floor((b.length-1)/2)]+b[Math.ceil((b.length-1)/2)])/2:0;db.nnTiming[k]=[...a,ms];return b.length>=30&&median>0?clamp(ms/median,.1,10):null}
 function review(prev,ok,d,ratio,ds,w=.5){
  const p=clean(prev),G=ok?3:1,D0=g=>clamp(W[4]-Math.exp(W[5]*(g-1))+1,1,10);
  let S,D,days,qualified,velocity=p?.velocity??.5,slow=p?.slow??0,speedN=p?.speedN??0;
  if(ok&&Number.isFinite(ratio)){let v=ratio*ratio/(1+ratio*ratio);velocity=speedN ? .3*v+.7*velocity : v;slow=ratio>1.5?Math.min(2,slow+1):0;speedN++}else if(!ok)slow=0;
  if(!p){S=W[G-1];D=D0(G);days=ok?1:0;qualified=false}
  else{
   const elapsed=Math.max(0,d-p.last),r=R(p,d);
   if(elapsed===0&&ok&&p.ok){S=p.S;D=p.D;days=p.days;qualified=p.qualified}
   else{
    const delta=-W[6]*(G-3),changed=p.D+delta*(10-p.D)/9;D=clamp(W[7]*D0(4)+(1-W[7])*changed,1,10);
    if(elapsed===0){const m=p.S**(-W[19])*Math.exp(W[17]*(G-3+W[18]));S=p.S*(ok?Math.max(1,m):m)}
    else if(ok)S=p.S*(1+Math.exp(W[8])*(11-p.D)*p.S**(-W[9])*(Math.exp(W[10]*(1-r))-1));
    else S=Math.min(W[11]*p.D**(-W[12])*((p.S+1)**W[13]-1)*Math.exp(W[14]*(1-r)),p.S*Math.exp(-W[17]*W[18]));
    days=ok?(p.ok?p.days+Number(elapsed>0):1):0;
    qualified=!!(ok&&p.ok&&(p.qualified||days>=3&&elapsed>=7))
   }
  }
  S=clamp(S,.001,36500);
  let n=interval(S,target(d,ds,w));if(ok&&slow>=2&&n>=7)n=Math.max(1,Math.ceil(n*.85));
  let due=ok?d+n:d;
  if(ok&&p?.ok&&p.due>d)due=Math.min(due,p.due);
  return {S,D,last:Math.max(d,p?.last??d),due,ok,days,qualified,velocity,slow,speedN}
 }
 const mastered=p=>!!(valid(p)&&p.ok&&p.qualified&&p.days>=3);
 const due=(p,d,ds,w=.5)=>valid(p)?Math.min(p.due,p.last+interval(p.S,target(d,ds,w))):Infinity;
 function item(p,d,ds,w=.5,seen=false,wrong=false,oldDue=Infinity){
  const has=valid(p),date=has?due(p,d,ds,w):oldDue,kind=has&&!p.ok||wrong?"wrong":Number.isFinite(date)&&date<=d?"due":!has&&!seen?"fresh":"check";
  const risk=has?1-R(p,d):seen ? .5 : 0,over=Number.isFinite(date)?clamp((d-date)/Math.max(1,has?date-p.last:7),0,1):0;
  const score=.40*risk+.28*Number(kind==="wrong")+.12*over+.08*(has?p.velocity??.5:.5)+.12*w;
  return {kind,score,last:has?p.last:Number.isFinite(date)?date:0,date,weight:w}
 }
 const order=["wrong","due","fresh","check"],compare=(a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind)||b.score-a.score||a.last-b.last;
 function pick(items,n,d,ds){
  const g=Object.fromEntries(order.map(k=>[k,[]]));for(const x of items)g[x.kind].push(x);
  for(const k of order)g[k].sort((a,b)=>b.score-a.score||a.last-b.last||String(a.key).localeCompare(String(b.key)));
  const close=gap(d,ds),late=g.wrong.length+g.due.length>=n*2,quota=close<=7?[3,5,0,2]:late?[4,4,1,1]:close<=21?[3,4,1,2]:[3,3,2,2],out=[],used=new Set();
  function take(k,count){while(g[k].length&&count>0&&out.length<n){const x=g[k].shift();if(used.has(x.key))continue;used.add(x.key);out.push(x.item);count--}}
  order.forEach((k,i)=>take(k,Math.floor(n*quota[i]/10)));
  for(const k of close<=7?["wrong","due","check","fresh"]:["wrong","due","fresh","check"])take(k,n-out.length);
  return out
 }
 return {dayNum,iso,dates,gap,target,interval,R,valid,clean,modes,timingData,timing,review,due,mastered,item,compare,pick}
})();

console.log((function tests(N){
 const checks=[];function a(ok,label){if(!ok)throw Error(label);checks.push(label)}
 let p=N.review(null,true,20800,null,[],.5);
 a(p.S===2.3065&&!N.mastered(p),"initial binary FSRS-6 Good");
 a(Math.abs(N.R(p,20800+p.S)-.9)<1e-10,"forgetting curve R(S)=90%");
 a(N.interval(30,.94)<N.interval(30,.90),"exam retention");
 a(N.target(20800,[],1)>N.target(20800,[],.5),"important words higher retention");
 for(let i=0;i<100;i++)p=N.review(p,true,20800,null,[]);
 a(p.days===1&&!N.mastered(p),"100 same-day successes cannot master");
 p=N.review(p,true,20803,null,[]);p=N.review(p,true,20811,null,[]);
 a(N.mastered(p),"3 days and 7-day gap");
 const failed=N.review(p,false,20812,null,[]);
 a(!N.mastered(failed)&&failed.due===20812&&failed.S<=p.S,"lapse");
 const d={};for(let i=0;i<30;i++)if(N.timing(d,"written-1",4000,true)!==null)throw Error("warmup");
 a(N.timing(d,"written-1",8000,true)===2&&N.timing(d,"recall-1",8000,true)===null,"30 valid samples per mode");
 const b={S:30,D:5,last:20800,due:20830,ok:true,days:3,qualified:true,velocity:.5,slow:1,speedN:5};
 const s=N.review(b,true,20830,2,[]),f=N.review(b,true,20830,1,[]);
 a(s.S===f.S&&s.due<f.due&&s.due-20830>=Math.ceil((f.due-20830)*.85),"speed adjustment limited to 15%");
 a(N.item(null,20800,[],1).score>N.item(null,20800,[],.3).score,"importance ranking");
 a(N.compare(N.item(failed,20812,[],.2),N.item(null,20812,[],1))<0,"error precedes important unseen");
 const pool=Array.from({length:80},(_,i)=>({key:"w"+i,item:i,kind:["wrong","due","fresh","check"][i%4],score:i/80,last:i}));
 let q=N.pick(pool,10,20800,[]);
 a(q.length===10&&new Set(q).size===10&&q.some(x=>x%4===2),"adaptive selection");
 a(N.modes({recall:p,written:failed,choice:{S:NaN}}).recall.qualified,"serialized state validation");
 a(N.dates(["2027-02-30","2027-01-16","2027-01-16"]).length===1,"invalid date rejection");
 for(let j=0;j<5;j++){let x;for(let i=0;i<365;i++){if(!x||x.due<=20800+i){x=N.review(x,(i+j)%7!==0,20800+i,j===1?2:null,[]);if(!N.valid(x))throw Error("simulation")}}}
 a(true,"5 simulated learners, 365 days");return checks
})(NN).join('\n'));
