using System;
using System.IO;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
namespace IIDX {
 sealed partial class Studio {
  async void Smoke(){
   try{
    var w=ui.CoreWebView2;
    int retries=300;
    while(--retries>0&&await w.ExecuteScriptAsync(@"!!(window.chrome.webview && latest?.desktop && latest.noUpload &&
      latest.count>=14186 && latest.catalog?.inf>=11000 && latest.catalog?.manual===0 &&
      document.getElementById('manualCharts') && document.querySelectorAll('#nav button').length===6 &&
      document.getElementById('publishing').hidden && document.getElementById('pickFiles').hidden===false)")!="true")
     await Task.Delay(100);
    if(retries==0)throw new Exception("工作台未能完成离线自检");
    if(await w.ExecuteScriptAsync(@"!!(latest.uploadDefaults?.record===false && latest.uploadDefaults?.offline===false &&
      document.getElementById('skipped') && document.querySelector('#all summary') && typeof renderClip==='function')")!="true")
     throw new Exception("上传默认值或单独导出入口校验失败");
    if(await w.ExecuteScriptAsync(@"!!(latest.player && !('capture' in latest.player) &&
      !document.getElementById('captureMode') && document.getElementById('scoreModes') &&
      document.getElementById('scoreThreshold') && document.getElementById('markPublished') &&
      document.getElementById('undoPublished') && document.getElementById('publicationDialog')?.open===false)")!="true")
     throw new Exception("单曲筛选或手动发布清单校验失败");
    if(await w.ExecuteScriptAsync(@"!!(document.title==='IIDX录像助手' &&
      document.querySelector('.brand-name')?.textContent==='IIDX录像助手' &&
      document.querySelector('aside').scrollWidth<=document.querySelector('aside').clientWidth+1)")!="true")
     throw new Exception("工作台名称或侧栏宽度校验失败");
    if(await w.ExecuteScriptAsync(@"!!(document.getElementById('clipsPending')?.getAttribute('aria-pressed')==='true' &&
      document.getElementById('clipsPublished') && document.getElementById('clipsAll') &&
      document.getElementById('toastUndo')?.hidden)")!="true")
     throw new Exception("成片发布状态筛选或撤销入口校验失败");
    if(await w.ExecuteScriptAsync(@"!!(document.getElementById('obsPasswordHelp') &&
      document.getElementById('obsRemember')?.checked === false &&
      document.getElementById('obsChange') && document.getElementById('obsClear') &&
      latest.obsCredential?.saved === false && latest.obsCredential.stored === false &&
      latest.obsCredential.temporary === false && !('password' in latest.obsCredential))")!="true")
     throw new Exception("首次启动的 OBS 密码设置校验失败");
    using(var f=File.OpenWrite(Path.Combine(App.Data,"工作台.png")))await w.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,f);
    await w.ExecuteScriptAsync("api('selfcheck').then(v=>window.selfCheck=v,e=>window.selfCheck={error:e.message})");
    retries=500;
    while(--retries>0&&await w.ExecuteScriptAsync("!!window.selfCheck")!="true")await Task.Delay(100);
    var result=await w.ExecuteScriptAsync("window.selfCheck");
    if(retries==0||!App.Yes(App.Decode(result),"ok"))throw new Exception("运行库自检失败 "+result);
    var media=Environment.GetEnvironmentVariable("IIDX_SELFTEST_MEDIA");
    if(!String.IsNullOrWhiteSpace(media)&&App.Smoke&&App.Local){
     var before=new FileInfo(media);long bytes=before.Length;
     var modified=before.LastWriteTimeUtc;
     await w.ExecuteScriptAsync(@"(async()=>{
      const file="+App.Serialize(media)+@";
      const first=await api('view');
      if(!first.noUpload||!first.desktop||first.rows.length||first.owner)throw Error('需要空白的本地测试环境');
      const sourceSeconds=await api('info',{f:file});
      await api('scan',{files:[file],upload:false});
      let v;
      do{
       await new Promise(resolve=>setTimeout(resolve,300));
       v=await api('view');
       if(!v.noUpload||v.owner||v.progress?.upload)throw Error('隔离校验失败');
      }while(v.busy||v.progress?.status==='running');
      const p=v.progress;
      if(p?.status!=='done'||p.failed||p.processed!==1||p.percent!==100||!v.rows.length)
       throw Error(p?.lastError||v.notice?.message||'未找到可验证的结算画面');
      const clips=[];
      for(const r of v.rows){
       if(r.uploaded||r.phase)throw Error('本地自检不允许上传');
       if(!r.out)continue;
       const seconds=await api('info',{f:r.out});
       if(!(seconds>0)||!(await api('image',{f:r.out,t:seconds/2})))throw Error('导出片段未通过解码');
       clips.push({title:r.title||r.dan,edition:r.gameVersion,course:!!r.dan,boundary:!!r.boundary,
        start:r.start,end:r.end,exitAt:r.edit?.exitAt,chart:r.chart,score:r.score,lamp:r.lamp,seconds});
      }
      if(p.exported!==clips.length)throw Error('导出数量不匹配');
      window.selfMedia={ok:true,sourceSeconds,results:v.rows.length,exported:clips.length,skipped:p.skipped,clips};
     })().catch(e=>{window.selfMedia={error:e.message}})");
     var until=DateTime.UtcNow.AddHours(3);
     while(await w.ExecuteScriptAsync("!!window.selfMedia")!="true"){
      if(DateTime.UtcNow>=until)throw new TimeoutException("离线验收超时");
      await Task.Delay(500);
     }
     string output=await w.ExecuteScriptAsync("window.selfMedia");
     var evidence=App.Decode(output);
     if(!App.Yes(evidence,"ok"))throw new Exception("本地录像验收失败 "+output);
     var after=new FileInfo(media);
     if(after.Length!=bytes||after.LastWriteTimeUtc!=modified)throw new Exception("验收期间源录像发生变化");
     var full=App.Decode(result);
     full["media"]=evidence;result=App.Serialize(full);
    }
    File.WriteAllText(Path.Combine(App.Data,"passed.json"),result,App.Utf8);
    closing=App.Closing=true;Close();
   }catch(Exception ex){Error(ex.Message);}
  }
 }
}
