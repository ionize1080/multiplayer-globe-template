export type GlobeUser={email:string};
export type LaunchSession={user:GlobeUser|null;failed?:boolean};
export type LaunchMode='home'|'guest'|'direct'|'standalone';

export function launchMode(host:string,query:string,mode?:string|null):LaunchMode{
  const params=new URLSearchParams(query);
  if(host==='map.ionize.club')return 'standalone';
  if(params.get('guest')==='1')return 'guest';
  if(params.get('explore')==='1')return 'direct';
  if(mode==='drag'&&!params.has('place')&&!params.has('forecast'))return 'direct';
  return 'home';
}

export async function launchSession(mode:LaunchMode,request=fetch):Promise<LaunchSession>{
  if(mode==='guest')return {user:null};
  try{
    const response=await request('/api/globe/me',{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error();
    const {user}=await response.json() as LaunchSession;
    return {user:user&&typeof user.email==='string'?user:null};
  }catch{return {user:null,failed:true};}
}
