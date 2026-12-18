import test from 'node:test'
import assert from 'node:assert/strict'
import {newChallenge,verifyIdToken} from './oidc.mjs'
test('challenge and real RSA signature verification',async()=>{
 const a=await newChallenge(),b=await newChallenge()
 assert.notEqual(a.state,b.state);assert.notEqual(a.nonce,b.nonce)
 assert.equal(a.challenge,Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(a.verifier))).toString('base64url'))
 const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify'])
 const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'test',alg:'RS256'}
 const now=Math.floor(Date.now()/1000),opts={client:'client',nonce:a.nonce,jwks:{keys:[jwk]},now}
 const claims={iss:'https://accounts.google.com',aud:'client',nonce:a.nonce,exp:now+300,iat:now,sub:'subject',email_verified:true,email:'test@example.invalid'}
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
 async function token(c=claims,h={alg:'RS256',kid:'test'}){
  const raw=encode(h)+'.'+encode(c)
  return raw+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(raw))).toString('base64url')
 }
 const jwt=await token()
 assert.equal((await verifyIdToken(jwt,opts)).sub,'subject')
 for(const patch of [{iss:'bad'},{aud:'bad'},{nonce:'bad'},{exp:now},{iat:now+120},{email_verified:false},{azp:'bad'}])await assert.rejects(verifyIdToken(await token({...claims,...patch}),opts))
 await assert.rejects(verifyIdToken(await token(claims,{alg:'none',kid:'test'}),opts))
 await assert.rejects(verifyIdToken(jwt,{...opts,jwks:{keys:[]}}))
 const [h,c,s]=jwt.split('.')
 await assert.rejects(verifyIdToken(h+'.'+encode({...claims,sub:'tampered'})+'.'+s,opts))
})
