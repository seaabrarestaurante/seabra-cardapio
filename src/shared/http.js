const ALLOWED_ORIGINS=["https://seabrarestaurante.net","https://www.seabrarestaurante.net"];
export const PRIMARY_ORIGIN=ALLOWED_ORIGINS[0];

export function corsOrigin(origin){
  if(origin==="null")return "null";
  if(ALLOWED_ORIGINS.includes(origin))return origin;
  if(/^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(String(origin||"")))return origin;
  if(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(String(origin||"")))return origin;
  return ALLOWED_ORIGINS[0];
}

export const J=(data,status=200,headers={})=>new Response(JSON.stringify(data,null,2),{status,headers:{"Content-Type":"application/json; charset=UTF-8",...headers}});
export const c=value=>Math.max(0,Math.round(Number(value)||0));
export const t=(value,max=500)=>String(value??"").slice(0,max);
export const pad=value=>String(Number(value)||0).padStart(3,"0");
export const key=(day,number)=>day+"#"+pad(number);

export function B(){
  const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/Bahia",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).formatToParts(new Date());
  const value=type=>(parts.find(part=>part.type===type)||{}).value||"";
  return {day:value("year")+"-"+value("month")+"-"+value("day"),time:value("hour")+":"+value("minute")};
}
