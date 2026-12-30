# IIDX 白灯录像助手

[**下载 Windows x64 普通版**](https://github.com/RuruHomu/IIDXWhite/releases/download/v1.3.0-beta.2/IIDXWhite-1.3.0-beta.2-win-x64.exe)　·　[离线完整版](https://github.com/RuruHomu/IIDXWhite/releases/download/v1.3.0-beta.2/IIDXWhite-1.3.0-beta.2-win-x64-offline.zip)　·　[版本说明与校验值](https://github.com/RuruHomu/IIDXWhite/releases/tag/v1.3.0-beta.2)

把整场 beatmania IIDX 录像自动剪成单曲。已有录像可以直接导入，也可以让助手控制 OBS 录制，在游戏退出后自动剪辑。默认只在本机处理，原录像会保留。

**1.3.0-beta.2 公开测试版**修复了 B 站「创作声明」菜单展开后卡住的问题。首次使用建议先剪一段本地录像，确认成片后再开启上传。

| 游戏版本 | 单曲剪辑 | B 站上传 |
| --- | --- | --- |
| IIDX 34 | 默认按成绩筛选，也可保留所有完整单曲 | 按成绩出片后可自动上传。选择全部完整单曲时可手动上传 |
| IIDX 22～33 | 保留完整单曲 | 在「成片」中手动选择 |
| INFINITAS | 仅支持查询和补充曲库 | 暂无录像适配 |

> **段位认定仍在试用。** IIDX 34 的日文「段位認定」入口可能漏识别，导致合格后没有段位成片。建议保留整场录像。

## 选一个下载包

| 文件 | 用法 |
| --- | --- |
| [普通版 EXE](https://github.com/RuruHomu/IIDXWhite/releases/download/v1.3.0-beta.2/IIDXWhite-1.3.0-beta.2-win-x64.exe) · 约 125 MB | 大多数人选这个。放在可写文件夹后双击，缺少 WebView2 时可按提示联网补装。 |
| [离线版 ZIP](https://github.com/RuruHomu/IIDXWhite/releases/download/v1.3.0-beta.2/IIDXWhite-1.3.0-beta.2-win-x64-offline.zip) · 约 420 MB | 不方便联网安装时选这个。完整解压后运行其中的助手，随包提供 WebView2 x64 安装程序。 |

两个包包含同一份助手。GitHub 页面底部的 **Source code** 供开发者使用。测试版尚未签名，可查看[下载校验值](https://github.com/RuruHomu/IIDXWhite/releases/download/v1.3.0-beta.2/SHA256SUMS.txt)和[使用说明](dist/使用说明.txt)。

面向 Windows 10、11 x64，要求 [.NET Framework 4.8 或更高版本](https://dotnet.microsoft.com/zh-cn/download/dotnet-framework/net48) 和 [WebView2 Runtime](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/#download-section)。包含 Node.js、FFmpeg、FFprobe、日英文字识别和曲库。若 NVENC 不可用，程序尝试 CPU 编码。首次启动会校验和准备运行文件。安装缺失的 WebView2 需要用户主动点击，失败时可重试或手动下载。

| 已验证范围 | 本轮结果 |
| --- | --- |
| [22 至 34 代完整单曲](docs/1.3-多代识别.md) | 20 份 SP 2P 实录，21 局均导出。其他站位和 DP 的跨代连续录像仍待补充。 |
| [段位认定](docs/1.3-段位样本.md) | 已有 13 代模式页、33 张公开结果图和组合录像。后续在 34 代日文实录中发现模式选择漏识别。 |
| 34 代 SP 1P | Windows 11 x64 本机实录识别、OBS 整场录制、自动停录、单曲导出。 |
| 34 代 SP 2P 和 DP | 各有 A、AA、AAA 实机结算截图及降分辨率样本。按成绩筛选尚缺这两类连续实录。 |
| 环境和投稿 | 已在 Windows 11 上完成单条真实上传及资料核对，停在待手动发布。全新系统缺组件安装、无 NVIDIA 显卡实机和公开发布仍待验证。 |

## 从一段录像开始

![玩家信息中的单曲剪辑、谱面等级、最低灯色和评分设置](docs/界面预览/单曲设置-1.3.png)

1. 「设置 → 玩家信息 → 单曲剪辑」默认选「34 代按成绩筛选」。想让 34 代也只剪起止，选「所有代都剪完整单曲」并保存。两种选择都能剪 22 至 33 代和合格段位。
2. 在「离线剪辑」按打歌顺序添加录像，点「开始分析」。建议保留完整的 16:9 游戏画面、进场黑屏和结算转场。进度条会显示当前步骤。
3. 打开「成片」查看结果。没剪出的局可展开跳过记录查看原因。清空列表会保留原录像、导出文件、统计和未处理的投稿。

**仅剪起止**的单曲用代数、序号和日期命名，例如 `【IIDX22】单曲 01 · 2026-12-29.mp4`。成片从进场黑屏开始，保留到结算退出转场。不会猜测曲名、成绩或灯色，不更新灯表，也不会自动上传。可在「成片」中手动上传。

**34 代按成绩筛选**时，默认 SP 1P、12 和 11 级、白灯及以上、评分不限。助手读取结算页历史最佳和本次成绩。模式、谱面等级、灯色、评分需要同时符合。首次出片也要有真实升灯或刷新 EX SCORE 的证据。同一谱面已有成片后，可选择升至白灯及以上再剪，或本次达到 AAA 并刷新最高分再剪。后者默认关闭。两种进步同时发生仍只剪一次。

按成绩剪出的成片使用「【IIDX34】歌名 谱面 灯色.mp4」。紫灯、绿灯、蓝灯、白灯、闪灯、全连对应 AC、EC、C、HC、EXC、FC。重名时会附加序号。曲名与谱面会参考曲库、物量、曲师和多帧结果。画面被裁切、换皮肤或调整轨道后如果识别变差，可在「设置 → 常规与高级 → 高级设置」查看画面标注旁的问号。

## 段位认定（试用）

当前 34 代的入口识别依赖英文 CLASS 选项。日文菜单可能在选择阶段就被跳过，延长合格画面停留时间也无法解决入口漏识别。

从刷卡前开始录制，保留模式选择、游玩、合格结算和本局结束。建议让合格页显示至少 2 秒。将光标停在「段位認定 / CLASS」并进入挑战即可，不需要切换剪辑方式。刷过 CLASS 后再改选其他模式会按最终选择处理。

确认本局合格后，从最后选定 CLASS 附近开始，保留选段、各曲和中间过渡，优先收在本局 GAME OVER。没有确认结束页时收在合格页。每次通过只导出一条，例如 `【IIDX34】段位认定 合格.mp4`。不按单曲筛选，不写单曲灯表。识别到段位但未合格或缺失合格结算时不会将其拆为普通单曲。

## 曲库与灯表

[曲库筛选预览](docs/界面预览/曲库筛选-1.3.png) · [手工补录示例](docs/界面预览/手工补录-1.3.png)

- 内置 2,283 首、14,186 张谱面。可按「IIDX 34」「INF」「仅 INF 收录」「手工补录」筛选。「仅 INF 收录」按整首歌曲计算。INF 指 INFINITAS，本轮增加曲库，尚未适配 INF 录像。
- 点「检查更新」同时查询 [Tachi](https://github.com/zkldi/Tachi/tree/main/db/seeds)、[TexTage](https://textage.cc/score/index.html) 和 [IIDX.directory](https://iidx.directory/)。前两站补 34 和 INF，第三站只补 INF。任一站通过校验即可增量同步。后两站独立于 GitHub。三站都失败也能用本地库。
- 在「设置 → 常规与高级 → 高级设置 → 手工补录曲库」粘贴文本。一行一张谱面，例如 `练习曲 | SPA | 11 | 1357 | 曲师 | INF`。依次填写曲名、谱面、等级、音符数（NOTES）。曲师和平台可省略，重名时请填写曲师。也能用制表符分隔。只在本机保存。

## 开练

只在需要整场录制时使用 [OBS Studio](https://obsproject.com/zh-cn/download)。选好场景，确保游戏声音录进第一音轨。点 OBS 顶部菜单「工具 → WebSocket 服务器设置」，启用服务和身份认证，端口用 4455。在「显示连接信息」复制密码，回到助手「开练」测试连接。[OBS WebSocket 说明](https://github.com/obsproject/obs-websocket#using-obs-websocket)

点「开始整场录制」，确认已录制再进入游戏。输出参数不同时可保留当前设置，或明确确认后调整为 1920 × 1080、60 FPS。更改可能影响同一配置的后续直播。首次打开助手、测试连接和离线剪辑均不会调整 OBS。

游戏进程退出满 12 秒后，助手停止自己启动的录制并分析。进程名留空时手动结束。原片留在 OBS 保存目录，回放缓存无需开启。

## B 站投稿

需要联网。点「扫码登录 B 站」，用手机确认。助手使用单独的 WebView2 登录环境。

- **决定上传哪些视频**　「开练」「离线剪辑」的开关只上传当次按成绩剪出的 34 代单曲和已合格段位。「成片」可以上传单条，也可以全选当前筛选下所有页中允许上传的成片。手动上传前请核对清单。
- **决定上传后做什么**　「设置 → B 站投稿」默认只上传并填写资料，由你选封面和发布。主动开启「自动投稿」后，资料和封面核对通过会实际提交。保存设置不会上传，恢复旧队列会沿用该批原设置。
- **封面和合集**　可选推荐封面或本地文件夹。横图建议接近 16:9。随机抽取一轮内不重复，新增图片可参与本轮。合集按完整名称匹配。禁推选项仅在加入合集后可用。可填写最多 10 个不同标签，也可清空。创作声明预填「内容无需标注」，请确认符合实际内容。
- **同页多稿**　每首独立一稿。自动填写期间请保留窗口，不要切换歌曲。遇到「待核对」可在原页检查，按需选择「只读复核」或「补填信息」。页面达到上限或无法区分同名稿件时，请先处理完当前页，再继续队列。
- **提交结果待确认**　先在创作中心核对。助手不会自动重复提交。建议首次试用保持自动投稿关闭。

## 升级及本机数据

更新前处理好打开的稿件，关闭旧版并备份整个「IIDX 数据」。在原目录打开新版可保留已有成片的路径及历史。放在新目录会创建独立数据。助手的登录资料在本机 WebView2 配置中，分享时只分发经过校验的附件。

- `clips` 保存 MP4 和同名投稿信息。`practice.json` 保存筛选偏好、灯表、任务、封面轮次和已剪片段，`practice.previous.json` 是可恢复的备份。
- 个人增量曲库和手工补录存放在 `songs.json`。源码模式使用 `songs.user.json`。升级时合并内置库，不删除现有曲目。
- `daily.csv` 保存每日统计，`areas.json` 保存桌面版标注。源码模式使用 `areas.user.json`。
- 「设置 → 常规与高级 → 更新记录」可离线浏览历史版本。桌面版可用 `--local` 关闭投稿入口。

## 开发与测试

在 Windows x64 下使用 PowerShell 7、Node.js 和 .NET Framework 64 位编译器。准备支持 libx264 的 [FFmpeg 构建](https://www.gyan.dev/ffmpeg/builds/) 到项目根目录，文件名为 `ffmpeg.exe`。本机有指定旧构建时可用 `desktop/Prepare-FFmpeg.ps1` 校验复制。使用源码入口 `IIDX.cmd` 时，数据保存在项目根目录。依赖个人录像和本机校准样本的测试会在缺少素材时跳过。

```powershell
npm.cmd ci --ignore-scripts --no-fund --no-audit
npm.cmd test
.\desktop\Prepare-WebView2.ps1
.\desktop\Release.ps1 -OutputDirectory '.verify\candidate'
.\desktop\Test-Distribution.ps1 -ReleaseDirectory '.verify\candidate' -VerifyOnly
```

输出目录必须尚未创建。准备脚本下载并校验微软独立安装器，不会运行安装器。完整验收方法和测试边界见[分发与验收](docs/1.2-分发与验收.md)。本机个人测试录像、游戏程序、账号、OBS 配置和成片均不进入分发包。

| 文件 | 作用 |
| --- | --- |
| `assistant.cjs`、`work.cjs`、`workbench.html` | 工作台、任务进度、数据存储 |
| `player.cjs`、`vision.cjs`、`result-reader.cjs`、`recognition.cjs` | 玩家筛选、识别、进步与去重 |
| `recording.cjs`、`obs-video.cjs` | OBS 录制和参数检查 |
| `boundaries.cjs`、`export.cjs` | 切点、静音检查与编码 |
| `bili*.cjs`、`bili-page.js` | 投稿队列、封面、表单与回读 |
| `desktop/`、`desktop.cjs` | WinForms、WebView2、进程通信和打包 |
| `catalog.cjs`、`songs.json` | 三站增量、手工补录与内置曲库 |
| `generations.cjs`、`sessions.cjs` | 跨代单曲、段位区间、34 代成绩合并 |
| `mode-select.cjs`、`course.cjs`、`goukaku.cjs` | 模式选择、整场跟踪、合格与结束画面 |

[版本记录](CHANGELOG.md) · [1.3 测试覆盖](docs/1.3-验收.md) · [INF 曲库与三站更新](docs/1.3-曲库.md) · [图标说明](docs/图标来源.md) · [1.2 投稿专项验收](docs/1.2-投稿验收.md)
