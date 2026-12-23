// Server-side API for an IONACS relying party. Use a dedicated RPC binding per application.
const idPattern = /^[a-z][a-z0-9-]{0,47}$/;
const valid = v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const hex = bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const nonce = ()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const hash = async v=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))));
const read = (req,name)=>(req.headers.get('Cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='))?.slice(name.length+1)||'';
const cookie=(name,value,age)=>name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
export function identityClient({app,origin,service,home='/',external=false}) {
  if(!idPattern.test(app)||new URL(origin).origin!==origin||!origin.startsWith('https:')||new URL(home,origin).origin!==origin) throw new Error('Invalid identity client');
  const name='__Host-id-'+app;
  const pending=name+'-flow';
  const token=req=>read(req,name);
  const trusted=req=>new URL(req.url).origin===origin;
  return {
    async start(req) {
      if (!trusted(req)||req.method!=='GET')return new Response(null,{status:403,headers});
      const state=nonce(),verifier=nonce();
      const params=new URLSearchParams({app,state,challenge:await hash(verifier)});
      const link='https://ionacs.com/api/identity/'+(external?'external':'authorize')+'?'+params;
      return new Response(null,{status:302,headers:{...headers,Location:link,'Set-Cookie':cookie(pending,state+'.'+verifier,300)}});
    },
    async finish(req) {
      const params=new URL(req.url).searchParams;
      const [state,verifier]=read(req,pending).split('.');
      const code=params.get('code');
      if(!trusted(req)||req.method!=='GET'||!valid(code)||!valid(state)||!valid(verifier)||state!==params.get('state'))
        return new Response('登录验证失败，请重新登录。',{status:400,headers});
      const result=await service.exchange(app,code,verifier);
      if(!result||!valid(result.token)||!(result.age>0&&result.age<=86400))
        return new Response('授权已失效，请重新登录。',{status:401,headers});
      const response=new Response(null,{status:303,headers:{...headers,Location:home,'Set-Cookie':cookie(name,result.token,result.age)}});
      response.headers.append('Set-Cookie',cookie(pending,'',0));
      return response;
    },
    async user(req) {
      if(!trusted(req)||!valid(token(req)))return null;
      return service.verify(app,token(req));
    },
    async logout(req) {
      if(!trusted(req)||req.method!=='POST'||req.headers.get('Origin')!==origin)return new Response(null,{status:403,headers});
      if(valid(token(req)))await service.revoke(app,token(req));
      return Response.json({ok:true},{headers:{...headers,'Set-Cookie':cookie(name,'',0)}});
    }
  };
}
