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
