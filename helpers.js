export function billingCnpj(value){return String(value||"").replace(/\D/g,"").slice(0,14)}
export function billingKey(prefix){return prefix+"-"+crypto.randomUUID().replace(/-/g,"").slice(0,24)}
export function billingCnpjDisplay(value){const digits=billingCnpj(value);return digits.length===14?digits.slice(0,2)+"."+digits.slice(2,5)+"."+digits.slice(5,8)+"/"+digits.slice(8,12)+"-"+digits.slice(12):digits}
