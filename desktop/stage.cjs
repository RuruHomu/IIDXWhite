'use strict';
// A positive list is intentional: no user directory, test video, login
// profile, receipt or lamp database can become part of the application.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const src=path.resolve(__dirname,'..');
const dest=path.resolve(process.argv[2]);
assert.ok(dest.startsWith(path.join(__dirname,'packages')+path.sep));
assert.ok(!fs.existsSync(dest));
fs.mkdirSync(dest,{recursive:true});
function copy(from,to=from){
 const source=path.resolve(src,from),target=path.join(dest,to);
 assert.ok(target.startsWith(dest+path.sep));
 assert.ok(!fs.lstatSync(source).isSymbolicLink());
 fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);
}
for(const f of ['assistant.cjs','bili.cjs','bili-form.cjs','bili-page.js','boundaries.cjs','desktop.cjs',
 'export.cjs','recording.cjs','vision.cjs','areas.json','profile.json','switch-end.json','songs.json','ffmpeg.exe'])copy(f);
copy(process.execPath,'node.exe');
copy('workbench.html','web/workbench.html');
copy('desktop/packages/webview2/runtimes/win-x64/native/WebView2Loader.dll','WebView2Loader.dll');
for(const dll of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll'])copy('desktop/packages/webview2/lib/net462/'+dll,dll);
for(const f of ['LICENSE.txt','NOTICE.txt'])copy('desktop/packages/webview2/'+f,'licenses/WebView2-'+f);
for(const f of ['Node-LICENSE','FFmpeg-GPL-3.0'])copy('desktop/packages/'+f,'licenses/'+f+'.txt');
const seen=new Set();
function dependency(name){
 if(seen.has(name))return;
 seen.add(name);
 const relative=path.join('node_modules',name),dir=path.join(src,relative);
 const info=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
 fs.cpSync(dir,path.join(dest,relative),{recursive:true,filter:file=>{
  if(fs.lstatSync(file).isSymbolicLink())throw Error('符号链接 '+file);
  if(['examples','test','tests','.github','.git','coverage'].includes(path.basename(file)))return false;
  if(name.startsWith('@tesseract.js-data/')&&path.basename(file)==='4.0.0')return false;
  if(name==='tesseract.js-core'&&path.basename(file).endsWith('.wasm.js'))return false;
  if(name==='tesseract.js'&&path.basename(file)==='dist')return false;
  return true;
 }});
 for(const child of Object.keys(info.dependencies||{}))dependency(child);
}
for(const name of ['@ffprobe-installer/ffprobe','@ffprobe-installer/win32-x64','obs-websocket-js','pngjs',
 'tesseract.js','@tesseract.js-data/jpn','@tesseract.js-data/eng'])dependency(name);
fs.writeFileSync(path.join(dest,'licenses','sources.txt'),[
 'Windows x64 local build','Node '+process.version+' · https://nodejs.org/',
 'FFmpeg 9.0.2 and FFprobe 20230213-2296078 · https://www.gyan.dev/ffmpeg/builds/',
 'IIDX chart data · https://github.com/zkldi/Tachi/tree/main/db/seeds',
 'Microsoft.Web.WebView2 1.0.4402.50 · https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50',
 ...[...seen].sort().map(name=>{const m=require(path.join(dest,'node_modules',name,'package.json'));return name+' '+m.version+' '+(m.license||'')})
].join('\r\n'));
console.log('Bundled dependencies: '+seen.size);
