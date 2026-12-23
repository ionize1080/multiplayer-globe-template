import {Miniflare,type MiniflareOptions} from 'miniflare';

// Windows may issue an ephemeral loopback port in the Fetch restricted list
// (observed 3659). Detect it before Miniflare opens its first binding proxy.
// Let the OS choose another port. No global port changes or fixed test ports.
const restricted=new Set([1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665,6666,6667,6668,6669,6679,6697,10080]);
export async function testWorker(options:MiniflareOptions){
  for(let i=0;i<8;i++){
    const mf=new Miniflare(options);
    try{
      const port=Number((await mf.ready).port);
      if(port>=1024&&!restricted.has(port))return mf;
    }catch(e){
      await mf.dispose();throw e;
    }
    await mf.dispose();
  }
  throw Error('Could not allocate a fetch-compatible loopback port for Miniflare');
}
