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
const seed=require('../songs.json'),stats=require('../catalog.cjs').stats(seed);
assert.ok(stats.ac>=12154&&stats.inf>=11000&&stats.songs>=2283&&stats.manual===0,'Check the bundled AC/INF seed');
assert.ok(seed.every(r=>!r.manual&&Object.keys(r).every(k=>['key','title','artist','genre','version','chart','level','notes','gameID','alias','platforms'].includes(k))),'Unexpected song metadata');
for(const f of ['catalog.cjs','inf-reader.cjs','inf-result.cjs','inf-signals.cjs','inf-signals.json','inf-course.cjs','inf-class.cjs','inf-class.json',
 'sessions.cjs','boundary-level.cjs','boundary-level.json','generations.cjs','generations.json','mode-select.cjs','mode-select.json','course.cjs','goukaku.cjs',
 'course-rank.cjs','course-rank.json','CHANGELOG.md','assistant.cjs','bili.cjs','bili-session.cjs','bili-form.cjs','bili-page.js','boundaries.cjs','desktop.cjs',
 'player.cjs','bili-settings.cjs','result-reader.cjs','result-features.json','obs-video.cjs','obs-credential.cjs','audio-check.cjs','clip-identity.cjs',
 'export.cjs','recording.cjs','vision.cjs','recognition.cjs','work.cjs','areas.json','profile.json','clear-types.json','switch-end.json','retention.cjs','scan-report.cjs','legacy-reader.cjs','classic-panel.cjs','classic-panel.json','legacy-ribbon.cjs','legacy-ribbon.json','transition-panel.cjs','gameplay-check.cjs','gameplay-check.json','songs.json','ffmpeg.exe'])copy(f);
copy(process.execPath,'node.exe');
copy('workbench.html','web/workbench.html');
copy('mascot.png','web/mascot.png');
copy('desktop/packages/webview2/runtimes/win-x64/native/WebView2Loader.dll','WebView2Loader.dll');
for(const dll of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll'])copy('desktop/packages/webview2/lib/net462/'+dll,dll);
for(const f of ['LICENSE.txt','NOTICE.txt'])copy('desktop/packages/webview2/'+f,'licenses/WebView2-'+f);
for(const f of ['Node-LICENSE','FFmpeg-GPL-3.0'])copy('desktop/packages/'+f,'licenses/'+f+'.txt');
copy('desktop/packages/LGPL-2.1.txt','licenses/LGPL-2.1.txt');
const seen=new Set();
function dependency(name){
 if(seen.has(name))return;
 seen.add(name);
 const relative=path.join('node_modules',name),dir=path.join(src,relative);
 const info=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
 for(const text of fs.readdirSync(dir)){
  if(!/^(?:licen[cs]e|copying|notice)(?:[-.].*)?$/i.test(text)||!fs.statSync(path.join(dir,text)).isFile())continue;
  copy(path.join(relative,text),path.join('licenses','npm',name.replaceAll('/','_'),text));
 }
 fs.cpSync(dir,path.join(dest,relative),{recursive:true,filter:file=>{
  if(fs.lstatSync(file).isSymbolicLink())throw Error('符号链接 '+file);
  if(['examples','test','tests','.github','.git','coverage'].includes(path.basename(file)))return false;
  if(name.startsWith('@tesseract.js-data/')&&path.basename(file)==='4.0.0')return false;
  if(name==='tesseract.js-core'&&path.basename(file).endsWith('.wasm.js'))return false;
  if(name==='tesseract.js'&&['dist','docs'].includes(path.basename(file)))return false;
  return true;
 }});
 for(const child of Object.keys(info.dependencies||{}))dependency(child);
}
for(const name of ['@ffprobe-installer/ffprobe','@ffprobe-installer/win32-x64','obs-websocket-js','pngjs',
 'tesseract.js','@tesseract.js-data/jpn','@tesseract.js-data/eng'])dependency(name);
fs.writeFileSync(path.join(dest,'licenses','sources.txt'),[
 'IIDX White '+require('../package.json').version+' Windows x64',
 'Node '+process.version+' · https://nodejs.org/dist/'+process.version+'/',
 'FFmpeg 9.0.2 and FFprobe 20230213-2296078397 · https://www.gyan.dev/ffmpeg/builds/',
 'FFmpeg · https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz',
 'FFprobe · https://github.com/FFmpeg/FFmpeg/tree/2296078397',
 'FFprobe npm wrapper · https://github.com/SavageCore/node-ffprobe-installer',
 'WebView2 Runtime · https://developer.microsoft.com/microsoft-edge/webview2/',
 'Tesseract language data · https://github.com/naptha/tessdata · https://github.com/tesseract-ocr/tessdata_fast',
 'tr46 · https://github.com/Sebmaster/tr46.js',
 'IIDX chart data · https://github.com/zkldi/Tachi/tree/main/db/seeds',
 'TexTage · https://textage.cc/score/index.html',
 'IIDX.directory · https://iidx.directory/ · https://github.com/vanhavel/iidx-db',
 'Microsoft.Web.WebView2 1.0.4402.50 · https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50',
 ...[...seen].sort().map(name=>{const m=require(path.join(dest,'node_modules',name,'package.json'));return name+' '+m.version+' '+(m.license||'')+' · https://registry.npmjs.org/'+name+'/-/'+name.split('/').at(-1)+'-'+m.version+'.tgz'})
].join('\r\n'));
console.log('Bundled dependencies: '+seen.size);
