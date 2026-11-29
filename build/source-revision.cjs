const{execFileSync}=require('node:child_process');
const officialOrigins=new Set([
 'https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL.git',
 'https://github.com/nirdesh-balar/GLOBAL-MARKET-TERMINAL',
 'git@github.com:nirdesh-balar/GLOBAL-MARKET-TERMINAL.git',
]);
module.exports=()=>{
 try{
  const run=args=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).replace(/\r?\n$/,'');
  const remote=run(['config','--local','--get-all','remote.origin.url']);
  if(!officialOrigins.has(remote)||run(['remote','get-url','--all','origin'])!==remote)throw Error('Unofficial project origin');
  const sha=run(['rev-parse','--verify','HEAD^{commit}']);if(!/^[a-f0-9]{40}$/.test(sha)||run(['status','--porcelain','--untracked-files=all']))throw Error('Exact clean source required');return sha;
 }catch(error){if(process.env.GMT_SIGNED_RELEASE==='1')throw Error('Signed releases require the exact clean official-origin source revision');return null;}
};
