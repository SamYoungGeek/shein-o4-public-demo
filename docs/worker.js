import {handle} from './server.js';
function connect(port){
  port.onmessage = async ({data:{id,url,method,headers,body}})=>{
    let status;
    try {
      await handle({url,method,headers,async *[Symbol.asyncIterator](){if(body) yield body;}},{
        writeHead(code){status=code;},
        end(text){port.postMessage({id,status,text});}
      });
    } catch(error){
      console.error(error);
      port.postMessage({id,status:500,text:'{"error":"demo_error"}'});
    }
  };
}
if('onconnect' in self) self.onconnect=e=>connect(e.ports[0]);
else connect(self);
