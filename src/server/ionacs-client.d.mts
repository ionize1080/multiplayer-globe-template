export function identityClient(opts:{app:string,origin:string,service:unknown,home?:string}): {
  start(req:Request):Promise<Response>;
  finish(req:Request):Promise<Response>;
  user(req:Request):Promise<{email:string}|null>;
  logout(req:Request):Promise<Response>;
};
