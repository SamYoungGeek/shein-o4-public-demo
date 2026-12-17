import {readFileSync,writeFileSync,mkdirSync,cpSync} from 'node:fs';
const read = name => readFileSync('src/'+name,'utf8');
mkdirSync('docs',{recursive:true});
cpSync('src/assets','docs/assets',{recursive:true});
for(const name of ['index.html','ops.html','client.js','ops-client.js','game.css','audio.js','themes.js','activity-copy.mjs','game.mjs','server.mjs','ops.mjs','ops-config.mjs']){
  let s=read(name).replaceAll('\r\n','\n').replaceAll('/assets/art/','./assets/art/').replaceAll('.mjs','.js');
  if(name.endsWith('.html')) s=s.replace('>开始寻货<','>开始寻货 · 模拟体验<').replaceAll('="/','="./').replace('./ops.js','./ops-client.js').replace('href="./"','href="./" target="_blank" rel="noopener"').replace('咚咚有货 · 活动运营</strong>','活动运营 · 本地模拟</strong>').replace('<title>','<title>浏览器演示 · ');
  if(name.endsWith('client.js')) s="import {demoFetch as fetch} from './bridge.js';\n"+s.replace("new URL('/', location.href)","new URL('./', location.href)");
  if(s.includes('node:')){
    s=s.replace(/^import .* from 'node:.*$/gm,'').replaceAll(/process\.env\.\w+/g,'undefined')
      .replace(/readFileSync\(new URL\('([^']+)', import.meta.url\), 'utf8'\)/g,(_,file)=>JSON.stringify(read(file)))
      .replace(/function canOperate[^]*?\n}/,'function canOperate(){ return true; }')
      .replace(/function authorized[^]*?\n}/,'function authorized(){ return false; }');
    s="const randomUUID = () => crypto.randomUUID();\n"+s;
  }
  if(name==='server.mjs') s=s.replace(/const files =[^]*?const resetToken = undefined;/,'')
    .replace(/  const asset = files[^]*?\n  }/,'')
    .replace('const server = createServer(async (req, res) => {','export async function handle(req,res) {')
    .split('});\nserver.listen')[0]+'}\n';
  writeFileSync('docs/'+name.replace('.mjs','.js'),s);
}
writeFileSync('docs/.nojekyll','');


