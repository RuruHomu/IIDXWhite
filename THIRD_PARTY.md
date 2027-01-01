# 协议和第三方组件

## 助手源码

IIDX录像助手的自有代码由 RuruHomu 以 [GNU GPL 第 3 版](LICENSE)（`GPL-3.0-only`）提供。此声明适用于 1.4.0-beta.4 至 1.4.0-beta.9。第三方组件、曲库和游戏相关内容保留各自的适用条款。

- [1.4.0-beta.9 完整源码](https://github.com/RuruHomu/IIDXWhite/archive/refs/tags/v1.4.0-beta.9.zip)包含 [Windows 构建脚本](desktop/Build.ps1)、[分发脚本](desktop/Release.ps1)、[运行文件清单生成脚本](desktop/stage.cjs)和[依赖版本锁定文件](package-lock.json)。构建步骤见 [README](README.md#开发与测试)。
- [发布页](https://github.com/RuruHomu/IIDXWhite/releases/tag/v1.4.0-beta.9)提供程序和完整许可文本。普通版与离线版使用同一个 EXE。离线包的 `licenses/` 目录提供分发组件的声明和 `sources.txt` 来源清单。

## 运行组件和源码

| 组件 | 本版用途与来源 |
| --- | --- |
| Node.js 26.13.1 | 后台进程。[源码、二进制和校验值](https://nodejs.org/dist/v26.13.1/)及包内 `Node-LICENSE.txt` |
| FFmpeg 9.0.2 | 独立 Windows 进程，负责解码和视频导出。[版本源码](https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz)及 [Gyan Essentials 构建说明](https://www.gyan.dev/ffmpeg/builds/) |
| FFprobe 2023-02-13 | 独立 Windows 进程，负责读取媒体信息。[对应源码提交](https://github.com/FFmpeg/FFmpeg/tree/22960783978d9e0b6d4a4ed21f503bd24662aa7e)、[Windows 二进制包](https://www.npmjs.com/package/@ffprobe-installer/win32-x64/v/5.1.0)及 [Node 包装器](https://github.com/SavageCore/node-ffprobe-installer) |
| WebView2 | 桌面界面使用 [Microsoft.Web.WebView2 1.0.4402.50](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50)。离线包附带[微软运行库安装程序](https://developer.microsoft.com/microsoft-edge/webview2/)，适用微软条款。SDK 声明见包内 `WebView2-LICENSE.txt` 和 `WebView2-NOTICE.txt` |
| OCR | [Tesseract.js](https://github.com/naptha/tesseract.js)、[Tesseract.js Core](https://github.com/naptha/tesseract.js-core)及[日文和英文识别数据](https://github.com/naptha/tessdata) |
| OBS 控制 | 使用 [obs-websocket-js](https://github.com/obs-websocket-community-projects/obs-websocket-js) 在本机连接 OBS。OBS Studio 由用户单独安装 |

本版随附的 FFmpeg 和 FFprobe 构建均启用 GPLv3。FFprobe 的 Node 包装器和可执行文件分别适用其上游许可。离线包提供 `FFmpeg-GPL-3.0.txt` 和 `LGPL-2.1.txt`。运行 `ffmpeg.exe -version` 或 `ffprobe.exe -version` 可查看构建选项。其他运行依赖的具体版本、来源和声明可查阅离线包中的 `licenses/sources.txt` 和 `licenses/npm/`。

## 数据和图形

曲目信息来源包括 [Tachi](https://github.com/zkldi/Tachi/tree/main/db/seeds)、[TexTage](https://textage.cc/score/index.html) 和 [IIDX.directory](https://iidx.directory/)。具体更新方式见[曲库说明](docs/1.3-曲库.md)。项目图标的制作方式见[图标说明](docs/图标来源.md)。

INFINITAS 识别使用量化的界面特征。段位字形对照取自本机 Noto Sans JP 的单字采样，运行时无需安装该字体。程序不附带字体文件或测试录像。

beatmania IIDX 及相关商标、游戏图像和音乐归各自权利人所有。开源许可不授予第三方游戏内容的使用权。仓库和安装包不提供游戏程序、歌曲音频、玩家完整录像或个人投稿资料。
