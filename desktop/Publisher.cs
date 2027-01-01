using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace IIDX {
 using Map=Dictionary<string,object>;

 // A batch uses the creator's own independent submission cards in one view.
 // No site gets the local workbench's WebMessageReceived bridge.
 sealed partial class Publisher:Form {
#if IIDX_FIXTURE
  const string MemberHost="member.iidx.invalid";
  const string PassportHost="passport.iidx.invalid";
#else
  const string MemberHost="member.bilibili.com";
  const string PassportHost="passport.bilibili.com";
#endif
  public const string Upload="https://"+MemberHost+"/platform/upload/video/frame";
  // The detached named input is present even when the real button routes
  // to the unnamed input in the upload wrapper. Match the button's owner.
  const string AreaInput=".bcc-upload-wrapper:has(> .upload-area) > input[type=\"file\"][accept*=\".mp4\" i]";
  const string SingleInput="input[name=\"buploader\"][type=\"file\"][accept*=\".mp4\" i]";
  static readonly string Driver=File.ReadAllText(Path.Combine(App.Base,"bili-page.js"),App.Utf8).Replace("member.bilibili.com",MemberHost);
  readonly WebView2 view=App.View();
  readonly Label banner=new Label();
  readonly HashSet<string> selected=new HashSet<string>();
  bool chosen,failed,loading,returnFromLogin;
  int epoch,selectionEpoch;
  public bool Attempted(string id){return selected.Contains(id);}
  public bool HasFile {get{return chosen;}}
  public Publisher(string caption){
   Text=caption+"  ·  "+App.Caption;Icon=App.Icon;
   StartPosition=FormStartPosition.CenterScreen;MinimumSize=new Size(810,610);
   Size=new Size(1320,935);BackColor=Color.FromArgb(17,12,35);
#if IIDX_FIXTURE
   Opacity=0;ShowInTaskbar=false;
#endif
   banner.Dock=DockStyle.Top;banner.Height=48;banner.ForeColor=Color.FromArgb(232,223,255);
   banner.BackColor=Color.FromArgb(33,23,54);
   banner.Paint+=(o,e)=>{
    var box=banner.ClientRectangle;
    if(box.Width<=0||box.Height<3)return;
    using(var accent=new System.Drawing.Drawing2D.LinearGradientBrush(box,Color.FromArgb(255,148,212),Color.FromArgb(124,231,245),0f))
     e.Graphics.FillRectangle(accent,0,box.Height-2,box.Width,2);
   };
   banner.Padding=new Padding(14,0,8,0);banner.TextAlign=ContentAlignment.MiddleLeft;
   banner.Font=new Font("Microsoft YaHei UI",10);
   // Reserve two lines on narrow or scaled displays without resizing the
   // creator page between individual form operations.
   banner.Height=Math.Max(banner.Height,banner.Font.Height*2+8);
   banner.Text="正在打开 B 站创作中心…";
   Controls.Add(view);Controls.Add(banner);
   FormClosing+=(o,e)=>{
    if(!chosen||App.Closing||e.CloseReason!=CloseReason.UserClosing)return;
    if(MessageBox.Show(this,"本页共选择过 "+selected.Count+" 条视频。关闭后可能丢失尚未保存的稿件。确认已处理本页所有稿件并关闭？",App.Caption,
      MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)e.Cancel=true;
   };
  }
  public void Raise(){
   if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
   Show();Activate();
  }
  static bool Allowed(Uri uri){
   return uri.Scheme=="https"&&uri.IsDefaultPort&&String.IsNullOrEmpty(uri.UserInfo)&&
      (uri.Host==PassportHost||uri.Host==MemberHost||uri.Host=="www.bilibili.com");
  }
  static bool Trusted(Uri uri){
   if(!Allowed(uri)||uri.Host!=MemberHost)return false;
   var p=uri.AbsolutePath.TrimEnd('/');
   return p=="/platform/upload/video"||p=="/platform/upload/video/frame";
  }
  public async Task Init(CoreWebView2Environment env){
   await view.EnsureCoreWebView2Async(env);
   var w=view.CoreWebView2;
   App.Secure(w,false);
   w.NavigationStarting+=(o,e)=>{
    Uri u;
    if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out u)||!Allowed(u)){
     e.Cancel=true;banner.Text="已阻止跳出哔哩哔哩，未向其他网站提供成片。";return;
    }
    loading=true;failed=false;epoch++;
    if(u.Host==PassportHost&&!chosen)returnFromLogin=true;
    banner.Text=chosen?"正在核对投稿页面，请不要重复选择文件。":"哔哩哔哩官方网页   ·   "+u.Host+"   ·   如需登录，请用哔哩哔哩 App 扫码并确认。";
   };
   w.NavigationCompleted+=(o,e)=>{
    loading=false;
    if(!e.IsSuccess){
     failed=true;
     banner.Text=chosen?"页面加载失败，上传结果待确认。请先核对创作中心，避免重复上传。":"页面未能加载。请检查网络，关闭窗口后再试。";
    }
   };
   w.ProcessFailed+=(o,e)=>{failed=true;banner.Text="投稿窗口发生异常，请先核对稿件。";};
#if IIDX_FIXTURE
   InstallMock(w,env);
#endif
   w.Navigate(Upload);
  }
  public async Task<object> Page(Map args){
   if(IsDisposed)return new {phase="closed"};
   if(failed)return new {phase="unavailable"};
   if(view.Source==null||view.Source.Scheme=="about")return new {phase="loading"};
   if(view.Source.Host==PassportHost)return new {phase="login"};
   if(loading)return new {phase="loading"};
   // The official passport page often returns to the creator homepage.
   // Never navigate away from a draft or a window that has selected a file.
   string route=view.Source.AbsolutePath.TrimEnd('/');
   if(!chosen&&returnFromLogin&&view.Source.Host==MemberHost&&
    (route==""||route=="/platform"||route=="/platform/home"||route=="/platform/index")){
    returnFromLogin=false;
    view.CoreWebView2.Navigate(Upload);
    return new {phase="loading"};
   }
   if(!Trusted(view.Source))return new {phase="outside"};
   if(chosen&&selectionEpoch!=epoch)return new {phase="changed"};
   var op=App.Get(args,"op");
   if(!chosen&&op!="read"&&op!="groups")throw new Exception("当前窗口不是助手新建的稿件");
   var meta=args.ContainsKey("meta")?args["meta"] as Map:null;
   bool automatic=App.Yes(meta,"autoPublish");
   if(op=="coverLocal")return await ChooseCover(args,meta);
   if(args.ContainsKey("picture"))throw new Exception("未识别的封面操作");
   if(op=="audit"||op=="submit"||op=="receipt"){
    var scope=args.ContainsKey("scope")?args["scope"] as System.Collections.IList:null;
    if(!automatic||scope==null||scope.Count!=selected.Count||!selected.Contains(App.Get(args,"clipId")))
     return new {phase="held",reason="无法确认本页自动投稿范围"};
    var pending=new HashSet<string>(selected);
    foreach(object key in scope)if(!pending.Remove(Convert.ToString(key)))return new {phase="held",reason="稿件清单不符"};
   }
   int stamp=epoch;
   var text=await view.CoreWebView2.ExecuteScriptAsync(Driver+"("+App.Serialize(args)+")");
   if(stamp!=epoch||IsDisposed||loading||text=="null")return new {phase="loading"};
   var data=App.Decode(text);
   var phase=App.Get(data,"phase");
   if(phase=="ready"&&!chosen){
    returnFromLogin=false;
    banner.Text=args.ContainsKey("filename")?"登录已确认，正在准备这条成片。":"已确认登录   ·   回到IIDX录像助手继续操作，登录信息保存在本机。";
   }
   if(chosen){
    if(phase=="ready"&&App.Get(data,"entry")=="add")
     banner.Text="本页已添加 "+selected.Count+" 条   ·   即将添加下一条独立稿件，请先不要切换。";
    else if(phase=="active")banner.Text="已定位到 "+Path.GetFileNameWithoutExtension(App.Get(args,"filename"))+"   ·   本页共 "+selected.Count+" 条。";
    else if(phase=="capacity"||phase=="noEntry"||phase=="changed"||phase=="sameTitle")
     banner.Text="已暂停添加   ·   请先处理并关闭本页，再回到助手继续队列。";
    else if(phase=="inactive")
     banner.Text="已暂停填写   ·   请通过助手的「查看投稿页」切换到对应稿件。";
    else if(phase=="occupied"||phase=="loading")
     banner.Text="还没读到本条上传任务   ·   请查看下方页面是否有提示，勿重复选择文件。";
    else if(phase=="sending"){
     string percent=App.Get(data,"percent");
     banner.Text=percent=="100"?"文件进度 100%   ·   仍需 B 站确认完成，请保留窗口并查看助手中的结果。":
      "B 站正在上传"+(percent==""?"":" "+percent+"%")+"   ·   上传完成后助手会自动填写投稿信息。";
    }else if(phase=="failed"||phase=="mismatch"||phase=="ambiguous"||phase=="login")
     banner.Text="上传结果需要检查   ·   请核对当前页面和创作中心，助手不会自动重传。";
    else if(phase=="uploaded"&&!data.ContainsKey("flags"))
     banner.Text="B 站已确认上传完成   ·   请查看助手中的表单核对结果。";
   }
   if(phase=="uploaded"&&chosen&&data.ContainsKey("flags")){
    var flags=data["flags"] as Map;
    banner.Text=PostingBanner.Form(flags,op=="read"&&App.Yes(args,"finalReview"),automatic,selected.Count);
   }
   if(phase=="verified")banner.Text="正在逐条核对本页稿件，请暂时不要切换或编辑。";
   if(phase=="held")banner.Text="已停止自动投稿   ·   "+App.Get(data,"reason");
   if(phase=="submitting"||phase=="pending")banner.Text="已请求投稿，请保留窗口，等待平台确认。请勿重复提交。";
   if(phase=="submitted")banner.Text="B 站已确认提交   ·   请在创作中心查看审核进度。";
   if(phase=="unknown")banner.Text="提交结果待确认   ·   请先核对创作中心，避免重复投稿。";
   return data;
  }
  void Check(int stamp,string clipId){
   if(IsDisposed||String.IsNullOrEmpty(clipId)||Attempted(clipId)||failed||loading||epoch!=stamp||
      (chosen&&selectionEpoch!=stamp)||view.Source==null||!Trusted(view.Source))
    throw new Exception("投稿页已改变，已停止选择文件");
  }
  // Record only whether this input received the browser's native event.
  // A framework can replace the input immediately in its change handler.
  // Do not dispatch a second event or infer upload success from this trace.
  const string ObserveInput=@"(function(key,css){
   const nodes=document.querySelectorAll(css), input=nodes[0];
   if(nodes.length!==1||input.disabled||input.files.length)return false;
   let evidence='none';
   const observe=e=>{
    if(e.target!==input||!e.isTrusted)return;
    if(e.type==='change'||evidence==='none')evidence=e.type;
   };
   const cleanup=()=>{
    document.removeEventListener('input',observe,true);
    document.removeEventListener('change',observe,true);
    input.removeAttribute('data-iidx-next');
    input.removeAttribute('data-iidx-cover');
    delete window[key];
   };
   const timer=setTimeout(cleanup,15000);
   document.addEventListener('input',observe,true);
   document.addEventListener('change',observe,true);
   window[key]=done=>{
    if(!done)return input.isConnected&&document.querySelector(css)===input&&
      document.querySelectorAll(css).length===1&&!input.disabled&&!input.files.length;
    clearTimeout(timer);cleanup();
    return evidence==='none'&&input.files.length===1?'files':evidence;
   };
   return true;
  })";
  void CheckCover(int stamp,string clipId){
   if(IsDisposed||!chosen||!Attempted(clipId)||failed||loading||epoch!=stamp||selectionEpoch!=stamp||
    view.Source==null||!Trusted(view.Source))throw new Exception("投稿页已改变，已停止选择封面");
  }
  async Task<object> ChooseCover(Map args,Map meta){
   string clipId=App.Get(args,"clipId");
   int stamp=epoch;
   CheckCover(stamp,clipId);
   if(!App.Yes(meta,"autoPublish")||App.Get(meta,"cover")!="local"||!args.ContainsKey("picture"))
    throw new Exception("本条没有选择本地封面");
   var picture=args["picture"] as Map;
   var file=new FileInfo(Path.GetFullPath(App.Get(picture,"file")));
   var ext=file.Extension.ToLowerInvariant();
   if(!file.Exists||file.Length==0||(ext!=".png"&&ext!=".jpg"&&ext!=".jpeg"&&ext!=".webp")||
      !String.Equals(file.DirectoryName,Path.GetFullPath(App.Get(picture,"folder")),StringComparison.OrdinalIgnoreCase)||
      (file.Attributes&FileAttributes.ReparsePoint)!=0)throw new Exception("封面图片路径已改变");
   // Verify the exact file reserved by the engine and keep it read-only
   // across the native choice. No path is passed to a site script.
   using(var stream=new FileStream(file.FullName,FileMode.Open,FileAccess.Read,FileShare.Read)){
    using(var h=SHA256.Create()){
     string digest=BitConverter.ToString(h.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
     if(digest!=App.Get(picture,"digest"))throw new Exception("封面图片已被替换");
    }
    string nonce=Guid.NewGuid().ToString("N");
    var query=new Map(args);
    query.Remove("picture");query["op"]="pinCover";query["nonce"]=nonce;
    var result=await Page(query) as Map;
    CheckCover(stamp,clipId);
    if(App.Get(result,"phase")!="uploaded"||!App.Yes(result,"acted"))
     throw new Exception("未找到本条稿件的封面入口");
    string selector="input[type=file][data-iidx-cover=\""+nonce+"\"]";
    var w=view.CoreWebView2;
    string key=App.Serialize("__iidx_"+Guid.NewGuid().ToString("N"));
    string observer="window["+key+"]";
    if(await w.ExecuteScriptAsync(ObserveInput+"("+key+","+App.Serialize(selector)+")")!="true")
     throw new Exception("封面入口未就绪");
    CheckCover(stamp,clipId);
    var doc=App.Decode(await w.CallDevToolsProtocolMethodAsync("DOM.getDocument","{\"depth\":0}"));
    int root=Convert.ToInt32(((Map)doc["root"])["nodeId"]);
    CheckCover(stamp,clipId);
    var nodes=App.Decode(await w.CallDevToolsProtocolMethodAsync("DOM.querySelectorAll",App.Serialize(new{nodeId=root,selector=selector})));
    var list=(System.Collections.IList)nodes["nodeIds"];
    if(list.Count!=1)throw new Exception("封面入口不唯一");
    CheckCover(stamp,clipId);
    if(await w.ExecuteScriptAsync(observer+"&&"+observer+"(false)")!="true")throw new Exception("封面入口已改变");
    CheckCover(stamp,clipId);
    await w.CallDevToolsProtocolMethodAsync("DOM.setFileInputFiles",App.Serialize(new{nodeId=Convert.ToInt32(list[0]),files=new[]{file.FullName}}));
    CheckCover(stamp,clipId);
    string observed=await w.ExecuteScriptAsync(observer+"&&"+observer+"(true)");
    bool changed=observed=="\"input\""||observed=="\"change\""||observed=="\"files\"";
    return new {phase="uploaded",acted=changed};
   }
  }
  public async Task<object> Choose(Map args){
   string input=App.Get(args,"file"),clipId=App.Get(args,"clipId");
   int stamp=epoch;
   Check(stamp,clipId);
   string path=Path.GetFullPath(input);
   var file=new FileInfo(path);
   if(!file.Exists||file.Length==0||file.Extension.ToLowerInvariant()!=".mp4"||
    !String.Equals(Path.GetDirectoryName(path),Path.Combine(App.Data,"clips"),StringComparison.OrdinalIgnoreCase)||
    (file.Attributes&FileAttributes.ReparsePoint)!=0)throw new Exception("成片路径无效");
   var prior=args["sheet"] as System.Collections.IList;
   if(prior==null||prior.Count!=selected.Count)throw new Exception("投稿页中的稿件数量已变化");
   // Never pass a local path to the page. Verify the same empty upload area
   // or the exact add-video control immediately before choosing this file.
   await Task.Delay(350);
   Check(stamp,clipId);
   string nonce=Guid.NewGuid().ToString("N");
   var query=new Map{{"op",chosen?"pinAdd":"read"},{"nonce",nonce},{"clipId",clipId},{"sheet",prior},
     {"slot",-1},{"title",App.Get(args,"title")},{"filename",Path.GetFileName(path)}};
   var current=await Page(query) as Map;
   string entry=App.Get(current,"entry");
   if(App.Get(current,"phase")!="ready"||(chosen?entry!="add":entry!=""&&entry!="area"))
    throw new Exception(chosen?"未确认独立的「添加视频」入口，请先处理并关闭本页，再继续队列":"投稿入口已变化，请核对");
   string selector=chosen?"input[type=file][data-iidx-next=\""+nonce+"\"]":entry=="area"?AreaInput:SingleInput;
   Check(stamp,clipId);
   // The protocol is scoped to this one in-process view. It never listens
   // on a debug port or attaches to another application or Edge profile.
   var w=view.CoreWebView2;
   string key=App.Serialize("__iidx_"+Guid.NewGuid().ToString("N"));
   string observer="window["+key+"]";
   if(await w.ExecuteScriptAsync(ObserveInput+"("+key+","+App.Serialize(selector)+")")!="true")
    throw new Exception("视频入口未就绪或已有文件");
   Check(stamp,clipId);
   var doc=App.Decode(await w.CallDevToolsProtocolMethodAsync("DOM.getDocument","{\"depth\":0}"));
   int root=Convert.ToInt32(((Map)doc["root"])["nodeId"]);
   Check(stamp,clipId);
   var nodes=App.Decode(await w.CallDevToolsProtocolMethodAsync("DOM.querySelectorAll",App.Serialize(new{nodeId=root,selector=selector})));
   var list=(System.Collections.IList)nodes["nodeIds"];
   if(list.Count!=1)throw new Exception("视频文件入口不唯一");
   Check(stamp,clipId);
   if(await w.ExecuteScriptAsync(observer+"&&"+observer+"(false)")!="true")
    throw new Exception("投稿页的文件入口已改变");
   string selection=App.Serialize(new{nodeId=Convert.ToInt32(list[0]),files=new[]{path}});
   Check(stamp,clipId);
   // Keep the exact validated file readable but not replaceable while
   // WebView2 resolves its path. Release it before polling upload progress.
   using(var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read)){
    if(Recycle.UploadIdentity(stream.SafeFileHandle,path)!=App.Get(args,"mediaIdentity"))
     throw new Exception("选择前成片已被移动、改写或替换，请核对文件");
    selected.Add(clipId);chosen=true;selectionEpoch=stamp;
    Text="B 站投稿  ·  "+selected.Count+" 条  ·  "+App.Caption;
    banner.Text="正在添加第 "+selected.Count+" 条独立稿件   ·   请暂时不要切换稿件。";
    await w.CallDevToolsProtocolMethodAsync("DOM.setFileInputFiles",selection);
   }
   string evidence="none";
   if(!IsDisposed&&!loading&&stamp==epoch&&view.Source!=null&&Trusted(view.Source)){
    string observed=await w.ExecuteScriptAsync(observer+"&&"+observer+"(true)");
    if(observed=="\"input\""||observed=="\"change\""||observed=="\"files\"")evidence=observed.Trim('"');
    if(!IsDisposed&&stamp==epoch)banner.Text=evidence=="none"?
     "正在等待 B 站显示上传任务   ·   请勿重复选择文件。":"文件已选择   ·   请保留窗口，等待上传完成后核对投稿信息。";
   }
   return new {attempted=true,evidence=evidence};
  }
 }
 // Presentation only. Intermediate reads describe a moving target, so only
 // the engine's final read can invite the player to inspect the current card.
 static class PostingBanner {
  public static string Form(Map flags,bool finalReview,bool automatic,int count){
   if(!finalReview)return automatic?"已上传，正在核对投稿信息和封面。请在助手「成片」查看结果。":
    "已上传，正在核对投稿信息。请暂时不要编辑或切换稿件。";
   var missing=new List<string>();
   if(flags==null||flags.Count==0)missing.Add("投稿表单");
   else{
    if(!App.Yes(flags,"declaration"))missing.Add("创作声明「内容无需标注」");
    if(!App.Yes(flags,"title"))missing.Add("标题");
    if(!App.Yes(flags,"desc"))missing.Add("简介");
    if(!App.Yes(flags,"category"))missing.Add("游戏分区");
    if(!App.Yes(flags,"tags"))missing.Add("标签");
    if(!App.Yes(flags,"group"))missing.Add("合集");
    if(!App.Yes(flags,"quiet"))missing.Add("推送设置");
   }
   if(missing.Count==0)return "本条上传完成，投稿信息已核对   ·   本页共 "+count+" 条。"+
    (automatic?"请查看助手的封面及投稿结果。":"全部完成后请逐条选封面并手动发布。");
   string fields=missing.Count>2?missing[0]+"、"+missing[1]+"等 "+missing.Count+" 项":String.Join("、",missing);
   return "已上传，未确认"+fields+"。核对后回助手「成片」点「只读复核」。";
  }
 }
}
