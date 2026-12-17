let worker;
try { worker=new SharedWorker(new URL('./worker.js',import.meta.url),{type:'module'}); }
catch { worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'}); }
const port=worker.port || worker;
const pending=new Map();
port.onmessage=({data})=>pending.get(data.id)?.(data);
export function demoFetch(url,{method='GET',headers={},body}={}){
  const id=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('demo timeout'));},8000);
    pending.set(id,({text,status})=>{
      clearTimeout(timer);
      pending.delete(id);
      resolve(new Response(text,{status,headers:{'Content-Type':'application/json'}}));
    });
    port.postMessage({id,url,method,headers:Object.fromEntries(new Headers(headers)),body});
  });
}
