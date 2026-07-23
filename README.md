# Hand Field X-Ray

一个完全在浏览器本地运行的双手手势 X-Ray 视觉项目。两只手的拇指与食指组成窗口四角；捏合可以冻结当前窗口，松手后继续创建下一个窗口。

![多彩 X-Ray 窗口演示](docs/preview.png)

## 作者

浏览器版设计与开发：[weidaodeyinghuaji](https://github.com/weidaodeyinghuaji)

我完成了本项目的浏览器端重构、WebGL X-Ray shader、MediaPipe 双手识别、多窗口冻结、捏合锁定、配色系统、离线资源打包和 Windows 一键启动。

## 功能

- 双手四指控制自由四边形 X-Ray 窗口
- 捏合锁定捏合前的稳定位置
- 同时保留 1–8 个窗口
- 撤销、清空、手动锁定和空格键锁定
- 冰川蓝、生命绿、紫电、熔岩红、琥珀金及多彩轮换
- X-Ray 强度、捏合灵敏度和冻结亮度调节
- 本地 MediaPipe 模型和 WASM，不上传摄像头画面
- Windows 免安装发布包，无需 TouchDesigner、Node.js 或 Python

## 直接使用

普通用户请从 [Releases](https://github.com/weidaodeyinghuaji/hand-field-xray/releases/latest) 下载 `HandField-XRay-Windows-v2.1.0.zip`：

1. 解压全部文件。
2. 双击 `启动手势XRay.bat`。
3. 在 Chrome 或 Edge 中允许摄像头权限。
4. 双手围出窗口，捏合拇指和食指锁定。

## 本地开发

```bash
npm install
npm run dev
```

构建发布文件：

```bash
npm run build
```

构建后可运行 `portable-server.ps1`，或执行根目录中的 `启动手势XRay.bat`。

## 项目结构

- `src/main.js`：手势状态、多窗口管理和 WebGL shader
- `src/style.css`：界面与设置面板
- `public/assets/models/`：本地 Hand Landmarker 模型
- `public/assets/wasm/`：MediaPipe Tasks Vision WASM
- `portable-server.ps1`：仅监听本机地址的便携 HTTP 服务器

## 来源与致谢

本项目的 X-Ray 手势窗口创意受到 [AKCodez/xray-vision-touchdesigner](https://github.com/AKCodez/xray-vision-touchdesigner) 启发。当前仓库是独立实现的浏览器版本，不包含原 TouchDesigner 工程。

手部关键点识别使用 Google MediaPipe `@mediapipe/tasks-vision` 和 Hand Landmarker 模型。第三方组件信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## License

本项目中原创的浏览器应用代码采用 [MIT License](LICENSE)；第三方库、模型和相关资产遵循各自许可证。

