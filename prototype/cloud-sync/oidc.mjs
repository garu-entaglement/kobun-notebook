const url64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const decode=s=>{
 if(!/^[A-Za-z0-9_-]+$/.test(s))throw Error('encoding')
 return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
}
const random=()=>url64(crypto.getRandomValues(new Uint8Array(32)))
export async function newChallenge(){
 const verifier=random()
 return {state:random(),nonce:random(),verifier,challenge:url64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)))),expires:Date.now()+300000}
}
// Caller supplies a trusted Google JWKS fetched from a pinned provider URL.
// Caller MUST atomically consume the server-side challenge before token exchange.
export async function verifyIdToken(jwt,{client,nonce,jwks,now=Math.floor(Date.now()/1000)}){
 if(typeof jwt!=='string'||jwt.length>16384||!client||!nonce)throw Error('token')
 const parts=jwt.split('.')
 if(parts.length!==3)throw Error('token')
 const parse=s=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(s)))
 const [h,c]=parts.slice(0,2).map(parse)
 if(h.alg!=='RS256'||typeof h.kid!=='string'||h.crit!==undefined)throw Error('algorithm')
 const keys=jwks.keys.filter(k=>k.kid===h.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'))
 if(keys.length!==1)throw Error('key')
 const key=await crypto.subtle.importKey('jwk',keys[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify'])
 if(key.algorithm.modulusLength<2048||!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(parts[2]),new TextEncoder().encode(parts.slice(0,2).join('.'))))throw Error('signature')
 if(!['https://accounts.google.com','accounts.google.com'].includes(c.iss)||c.aud!==client||(c.azp!==undefined&&c.azp!==client)||c.nonce!==nonce||
 !Number.isSafeInteger(c.exp)||c.exp<=now||!Number.isSafeInteger(c.iat)||c.iat>now+60||c.iat<now-600||
 typeof c.sub!=='string'||!c.sub||typeof c.email!=='string'||c.email_verified!==true)throw Error('claims')
 return {...c,iss:'https://accounts.google.com'}
}
