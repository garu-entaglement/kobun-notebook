// Administrative helper only. Keep output and identifiers outside source control.
import {hash} from './common.mjs'
export async function issueInvite(DB,email){
 if(typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email))throw Error('email')
 const code=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')
 await DB.prepare('INSERT INTO invitations(token_hash,email,expires) VALUES(?,?,unixepoch()+86400)').bind(await hash(code),email).run()
 return code
}
