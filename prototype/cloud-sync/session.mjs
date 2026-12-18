import {hash} from './common.mjs'
import {newChallenge,verifyIdToken} from './oidc.mjs'
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
const isToken=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{32,128}$/.test(s)
const cookie=(name,value,age)=>`${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`
const stmt=(DB,sql,...args)=>DB.prepare(sql).bind(...args)
function configCheck(c){
 if(!c.client||!['english','kobun'].includes(c.app)||new URL(c.redirect).protocol!=='https:')throw Error('config')
}
export async function beginLogin(DB,c){
 configCheck(c)
 const challenge=await newChallenge(),browser=token()
 await stmt(DB,'INSERT INTO login_challenges VALUES(?,?,?,?,?,?)',await hash(challenge.state),await hash(browser),c.app,challenge.nonce,challenge.verifier,Math.floor(challenge.expires/1000)).run()
 const url=new URL('https://accounts.google.com/o/oauth2/v2/auth')
 url.search=new URLSearchParams({client_id:c.client,redirect_uri:c.redirect,response_type:'code',scope:'openid email',state:challenge.state,nonce:challenge.nonce,code_challenge:challenge.challenge,code_challenge_method:'S256'}).toString()
 return {url:url.href,cookie:cookie('__Host-sync-login',browser,300)}
}
// Provider exchange uses a fixed URL; never log tokens or expose them to the browser.
export async function googleExchange({code,verifier,client,secret,redirect},fetcher=fetch){
 const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,code_verifier:verifier,client_id:client,client_secret:secret,redirect_uri:redirect,grant_type:'authorization_code'})})
 if(!r.ok)throw Error('exchange')
 const body=await r.json();if(typeof body.id_token!=='string')throw Error('token')
 return body.id_token
}
// c.jwks comes only from a trusted server-side Google key cache. c.exchange is a server-side adapter.
export async function finishLogin(DB,c,{state,browser,code,device,invite}){
 configCheck(c)
 if(!isToken(state)||!isToken(browser)||typeof code!=='string'||!code||code.length>4096||!isToken(device))throw Error('input')
 const challenge=await stmt(DB,'DELETE FROM login_challenges WHERE state_hash=? AND browser_hash=? AND app=? AND expires>unixepoch() RETURNING nonce,verifier',await hash(state),await hash(browser),c.app).first()
 if(!challenge)throw Error('state')
 const jwt=await (c.exchange??googleExchange)({...c,code,verifier:challenge.verifier})
 const claims=await verifyIdToken(jwt,{client:c.client,nonce:challenge.nonce,jwks:c.jwks})
 const user=await stmt(DB,'SELECT id FROM users WHERE issuer=? AND subject=? AND active=1',claims.iss,claims.sub).first()
 if(!user&&!isToken(invite))throw Error('invitation required')
 const uid=user?.id??crypto.randomUUID()
 const sid=token(),csrf=token(),expires=Math.floor(Date.now()/1000)+3600
 const args=[device,c.app,await hash(sid),await hash(csrf),expires]
 if(user)await stmt(DB,'INSERT INTO start_session VALUES(?,?,?,?,?,?)',uid,...args).run()
 else await stmt(DB,'INSERT INTO enroll VALUES(?,?,?,?,?,?,?,?,?)',uid,claims.sub,claims.email,await hash(invite),...args).run()
 return {cookie:cookie('__Host-sync',sid,3600),clearLogin:cookie('__Host-sync-login','',0),csrf,uid,device,app:c.app,expires}
}
// Authenticated helpers; every call derives uid and device from the session, never a request body.
export async function authContext(DB,{sid,csrf,app}){
 if(!isToken(sid)||!isToken(csrf)||!['english','kobun'].includes(app))throw Error('auth')
 const row=await stmt(DB,`SELECT s.uid,s.device,s.app FROM auth_sessions s JOIN users u ON u.id=s.uid JOIN devices d ON d.uid=s.uid AND d.device=s.device WHERE token_hash=? AND csrf_hash=? AND s.app=? AND s.expires>unixepoch() AND u.active=1 AND d.revoked IS NULL`,await hash(sid),await hash(csrf),app).first()
 if(!row)throw Error('auth')
 return row
}
export async function logout(DB,credentials){
 await authContext(DB,credentials)
 await stmt(DB,'DELETE FROM auth_sessions WHERE token_hash=?',await hash(credentials.sid)).run()
 return cookie('__Host-sync','',0)
}
