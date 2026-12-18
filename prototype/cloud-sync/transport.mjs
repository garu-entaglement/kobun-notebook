// No background auto-sync yet. Caller supplies authenticated same-origin fetch.
export async function sendOne(queue,request){
 const packet=await queue.packet()
 if(!packet)return 'idle'
 let response
 try{response=await request('/v1/sync/push',{method:'POST',body:JSON.stringify(packet),headers:{'content-type':'application/json'},cache:'no-store',credentials:'same-origin'})}
 catch{return 'offline'}
 if(response.status===409){await queue.conflict(packet.events[0].id);return 'conflict'}
 if(response.status===401||response.status===403)return 'sign-in'
 if(!response.ok)return 'retry'
 try{await queue.acknowledge(packet,await response.json());return 'sent'}
 catch{return 'retry'}
}

// Pull is explicitly invoked; queue.receive still verifies account/app/epoch and sequence.
export async function pullPage(queue,scope,request){
 const before=await queue.inspect()
 if(before.items.some(x=>['ready','intent','ambiguous','conflict'].includes(x.status)))return 'pending'
 const params=new URLSearchParams({app:scope.app,epoch:String(scope.epoch),cursor:String(before.cursor)})
 let response
 try{response=await request('/v1/sync/pull?'+params,{method:'GET',cache:'no-store',credentials:'same-origin'})}catch{return 'offline'}
 if(response.status===401||response.status===403)return 'sign-in'
 if(response.status===409)return 'conflict'
 if(!response.ok)return 'retry'
 try{
  const {hash}=await import('./common.mjs'),page=await response.json()
  if(!Array.isArray(page.events)||page.events.length>50||page.uid!==scope.uid||page.app!==scope.app||page.epoch!==scope.epoch)return 'invalid'
  for(const e of page.events){const {seq,digest,...body}=e;if(await hash(JSON.stringify(body))!==digest)return 'invalid'}
  if(!page.events.length)return 'idle'
  await queue.receive(page);return 'received'
 }catch{return 'retry'}
}
