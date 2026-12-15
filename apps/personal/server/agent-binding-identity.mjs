import { t } from './i18n.mjs';
import { lstat, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { digest, APIError } from './store.mjs';
async function bounded(path){try{const info=await stat(path);if(!info.isFile()||info.size>524288)throw new Error();return await readFile(path,'utf8');}catch{throw new APIError(409,'binding_identity_unknown',t('servererrors.bindingIdentityUnknown'));}}
async function codexConfig(path) {
  try { await lstat(path); }
  catch (error) {
    if (error.code === 'ENOENT') return '';
    throw new APIError(409, 'binding_identity_unknown', t('servererrors.bindingIdentityUnknown'));
  }
  return bounded(path);
}
function subject(token){try{return JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8')).sub||null;}catch{return null;}}
/** Private hash only. Credentials and endpoint material never leave the host. */
export async function agentBindingIdentity(agentId,deps={}, { accountOnly = false } = {}){
 const env=deps.env||process.env,home=deps.home||homedir();
 if(agentId==='codex'){
  if(['CODEX_API_KEY','CODEX_ACCESS_TOKEN','OPENAI_API_KEY','OPENAI_BASE_URL','OPENAI_ORG_ID','OPENAI_PROJECT_ID'].some(k=>env[k]))throw new APIError(409,'binding_transport_unsupported',t('servererrors.bindingTransportUnsupported'));
  const directory=env.CODEX_HOME||join(home,'.codex');let auth;try{auth=JSON.parse(await bounded(join(directory,'auth.json')));}catch{throw new APIError(409,'binding_identity_unknown',t('servererrors.bindingFileInvalid'));}
  const identity=auth.OPENAI_API_KEY?{type:'api_key',keyHash:digest(auth.OPENAI_API_KEY)}:{type:auth.auth_mode||'chatgpt',accountId:auth.tokens?.account_id||null,idTokenSubject:subject(auth.tokens?.id_token)};
  if (accountOnly) return digest(JSON.stringify(identity));
  const config=await codexConfig(join(directory,'config.toml'));
  return digest(JSON.stringify({identity,config}));
 }
 if(agentId==='pi'){
  const directory=env.PI_CODING_AGENT_DIR||join(home,'.pi/agent');
  if (accountOnly) return digest(await bounded(join(directory,'auth.json')));
  // Opaque OAuth credentials may rotate; conservative invalidation requires a new test.
  return digest(JSON.stringify(await Promise.all(['auth.json','settings.json','models.json'].map(name=>bounded(join(directory,name))))));
 }
 throw new APIError(409,'binding_identity_unsupported',t('servererrors.bindingIdentityUnsupported'));
}
