import {forwardVeaix} from '@veaix/app-kit/gateway';
import {digest} from './globe-auth';
import {weatherBudget,WeatherLimit} from './weather-access';

// Bind to the non-reusable mailbox row, not the address (which may be reissued).
export async function assistantSubject(db:D1Database,email:string){
  const row=await db.prepare('SELECT id FROM address WHERE name=?').bind(email).first<{id:number}>();
  if(!row||!Number.isSafeInteger(row.id)||row.id<1)throw Error('Account unavailable');
  return digest('ionacs:mailbox:v1:'+row.id);
}

/** Only reached after the map's IONACS session check. Never forward the session. */
export async function mapAssistant(request:Request,env:Env,email:string,keys=false){
  try{
    const user=await assistantSubject(env.MAIL_DB,email);
    return await forwardVeaix(request,{
      app:'map',subject:user,purpose:keys?'keys':'chat',maxBytes:keys?12000:760000,
      allowedOrigins:['https://ionize.club','https://map.ionize.club'],
      service:env.VEAIX,region:request.cf?.country==='CN'?'CN':'other',
      reserve:()=>keys?weatherBudget(env.MAIL_DB,1,'assistant-keys:'+user,{minute:14,day:250},{prefix:'map-keys',minute:180,hour:2500,day:14000}):
        weatherBudget(env.MAIL_DB,1,'assistant:'+user,{minute:16,day:200},{prefix:'map-assistant',minute:55,hour:220,day:460})
    });
  }catch(err){
    const limited=err instanceof WeatherLimit;
    return Response.json({error:limited?'地图助手请求较多，请稍后再试。':'暂时无法连接地图助手，请稍后再试。'},
      {status:limited?429:503,headers:{'Cache-Control':'private, no-store'}});
  }
}
