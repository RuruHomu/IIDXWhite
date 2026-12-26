# IIDX 白灯录像助手

适用于 Windows x64 的 beatmania IIDX 34 录像工具。它能从整场录像中识别结算，按谱面和历史灯筛选成绩，导出独立视频，并在启用上传后为每首歌准备一份 B 站稿件。当前预设针对 1080p、60 fps、1P 手元布局。

[下载 Windows 测试版](https://github.com/RuruHomu/IIDXWhite/releases/tag/v1.0.0-beta.1) · [使用说明](dist/使用说明.txt)

## 快速开始

把 EXE 放到可写的文件夹后双击。程序带有曲库、日英 OCR、FFmpeg、FFprobe 和 Node.js。需要 Microsoft Edge WebView2 Runtime 和支持 NVENC 的 NVIDIA 显卡。只有自动录制需要额外运行 OBS。

- **离线剪辑**　选择 MP4、MKV 等录像，按时间顺序排列，点击「开始分析」。旧灯不明、识别结果有冲突或剪辑边界不清楚时，到成绩列表点「核对」。
- **开练**　在 OBS 选好场景，确认游戏声音在第一音轨，启用本机 WebSocket 端口 4455。在工作台输入密码和实际进程名，开始录制后再启动游戏。检测到游戏退出并连续 12 秒未恢复时自动停录。进程名留空可手动结束。原始录像保留。
- **画面标注**　布局不同或识别不稳定时，取帧框选轨道、结算、谱面、灯色等区域。标注会更新本机识别模板。

## 成片与投稿

HC、EXC 只保留 11 和 12 级的升灯成绩，FC 不限等级。不同谱面独立记灯。段位合格后按完整过程保留。剪辑从进场黑屏的后段开始并对黑屏静音，结尾定位到结算后的紫色转场。输出格式为 **【IIDX34】歌名 谱面 灯色.mp4**，同名文件自动加序号。

自动上传默认关闭。需要上传时点「扫码登录 B 站」，用手机哔哩哔哩 App 在官方页面确认登录。开始录制或扫描前勾选自动上传，只将本次成功导出的成片送入队列。也可逐条点「上传」。

| 项目 | 规则 |
| --- | --- |
| 11 级、12 级 | 精确匹配 IIDX-11、IIDX-12 |
| 低星 FC、段位 | 不加入合集 |
| 分区和标签 | 游戏，IIDX、BEMANI、音游、beatmania、手元 |
| 合集通知 | 核对「此稿件不生成更新推送」 |
| 上传结果 | 读取网页明确的完成状态，再核对标题、简介、标签、分区、合集与通知开关 |

**每首一稿，封面和发布由用户完成。** 请保留待发布窗口并核对水印、声明和文案。登录失效或页面变化会暂停队列。无法确认是否传完时，先检查原稿件，助手不会自动重传。

## 本地数据

桌面版在 EXE 旁创建 `IIDX 数据`，其中 `clips` 存放成片和同名投稿信息，`practice.json` 存放灯表和队列，`daily.csv` 存放每日统计。导出成功即更新灯表。更换目录前先关闭程序并备份数据。登录状态由 WebView2 独立存放在本机，勿分享其用户资料目录。

源码入口 `IIDX.cmd` 使用项目根目录作为独立数据目录，通过专用 Edge 窗口登录。`IIDX-Local.cmd` 或桌面程序的 `--local` 参数可完全停用投稿功能。测试素材、登录资料、灯表与上传回执均不随仓库分发。

## 源码与验证

使用 Windows x64、PowerShell 7 和 Node.js，开发机使用 Node 26。桌面版由 .NET Framework 的 64 位编译器构建，首次打包会准备 WebView2 SDK 和第三方许可文件。

```powershell
npm.cmd ci --ignore-scripts --no-fund --no-audit
npm.cmd test
.\desktop\Build.ps1 -SelfTest
```

打包和源码运行需要项目根目录的 `ffmpeg.exe`。已运行过测试版时，构建脚本会从本机助手运行库校验并复制 FFmpeg，也可单独执行 `.\desktop\Prepare-FFmpeg.ps1`。手动准备时可使用 [Gyan 的 FFmpeg 构建](https://www.gyan.dev/ffmpeg/builds/)，本版实测 9.0.2 essentials，要求支持 h264_nvenc。生成的程序在 `dist` 中。

默认测试覆盖剪辑规则、录制归属、进程退出、队列恢复、防重复及离线投稿表单。表单测试需要本机 Edge，网络请求由模拟页接管。另有 5 项检查依赖本机 test/v2 样片，缺少录像时会跳过。OBS 端到端试验使用独立配置和已有实机录像模拟游戏进程退出。真实手台、不同场景布局和新账号登录后的站点行为需另行确认。

| 目录或文件 | 用途 |
| --- | --- |
| `assistant.cjs`、`workbench.html` | 应用逻辑、工作台 |
| `recording.cjs`、`vision.cjs`、`boundaries.cjs`、`export.cjs` | OBS、识别、首尾帧与编码 |
| `areas.json`、`profile.json`、`switch-end.json` | 画面特征、识别样本标签与转场参考 |
| `bili*.cjs`、`bili-page.js` | 投稿队列、网页操作与核对 |
| `desktop/`、`desktop.cjs` | WinForms、WebView2、进程通信和打包 |
| `songs.json` | 从 [Tachi 数据](https://github.com/zkldi/Tachi/tree/main/db/seeds) 整理的 34 代曲库，共 1,969 首歌、12,154 张谱面 |

当前为个人测试版。仓库未包含游戏本体、原始视频或 OBS 用户配置。