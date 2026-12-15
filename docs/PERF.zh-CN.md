# 性能与调试（House 3D）

本文说明 3D 舞台右上角的 FPS 调试角标、画质档位与 GPU 检测，以及 Windows 上「感觉卡」时该查什么。
代码位置：`web/src/three/world.js`（渲染循环、阴影、`world.stats()`）、`web/src/three/quality.js`
（GPU 检测与档位）、`web/src/main.js`（角标 DOM）。

## 1. FPS 角标

调试阶段默认显示在 3D 舞台右上角（在标题栏下方、控制面板左侧；手机上就是窗口右上角）：

```
FPS 58 · 17 ms · 130 calls
```

- **FPS**：最近实际绘制的帧间隔的指数移动平均（EMA），约每秒刷新 2 次。它不是 `requestAnimationFrame`
  的调用次数：受 `maxFps` 限制而跳过的刷新、以及页面隐藏时的暂停都不算。
- **ms**：同一 EMA 换算的单帧耗时（`1000 / FPS`）。
- **calls**：上一帧的 `renderer.info.render.calls`，包含场景、阴影贴图和 bloom 后处理的所有绘制调用。
- **—**：舞台空闲。渲染是按需驱动的——没有动画、没有交互时不会画帧，所以此时显示
  `FPS — · — ms · — calls`。转动/缩放镜头、开关灯、等灯具淡入，就会看到实时数字。
- **软件渲染**：浏览器报告的是软件光栅化器（SwiftShader / llvmpipe / WARP / 虚拟机 GPU 等），
  此时强制使用 low 画质，并在角标末尾标出 `· 软件渲染`。

URL 开关：

| 参数 | 作用 |
| --- | --- |
| `?fps=0` | 隐藏角标（默认显示） |
| `?quality=low` / `high` | 固定画质档位（存在本机 localStorage） |
| `?quality=auto` | 清除固定档位，恢复按 GPU 自动选择 |
| `?lamp=0.6` | 临时把灯调暗到 60%（0.1–2；同时作用于灯光增益、灯体自发光和 bloom 强度） |
| `?sun=215,-12` | 调试用：把太阳固定在方位角 215°、仰角 −12°（夜间） |

角标本身只读取 `world.stats()`，不会调用 `wake()`，因此不会让渲染循环保持运行；它也不占布局
（`position: fixed`、`pointer-events: none`）。

## 2. 画质档位与 GPU 检测

`three/quality.js` 在启动时读取 `WEBGL_debug_renderer_info` 的 unmasked renderer 字符串：

- 老移动 GPU（`Adreno (TM) 2xx–5xx`、老 Mali、PowerVR）或 `navigator.deviceMemory <= 2` → **low**
- 软件/虚拟 GPU：`SwiftShader`、`llvmpipe`、`softpipe`、`Microsoft Basic Render`、`WARP`、
  `Parallels`、`VMware`、`VirtualBox`、`virgl` → **强制 low**（即使本机固定过 high），并在角标标注
  `软件渲染`
- 其余 → **high**

控制台会打印一行 `[house3d] quality: low|high (auto|pinned|software; GPU: …)`。low 档的主要差别：
四分之一分辨率的精简 bloom、移动时 1× 像素比/静止后再补清晰帧、最多 2 盏灯投影、太阳阴影 1024、
关闭窗光补光、扁平 UI；high 保留完整泛光和最多 8 盏灯投影。两档都启用几何合并、熄灭的灯不进入
shader、灯光裁剪。

## 3. Windows 上检查 GPU 加速

先确认浏览器到底有没有硬件 WebGL：

1. 打开 `chrome://gpu`，看 **Graphics Feature Status**：
   - `WebGL: Hardware accelerated`
   - `WebGL2: Hardware accelerated`
   - 若是 `Software only, hardware acceleration unavailable`，就是软件渲染。舞台角标会出现
     `软件渲染`，画质被降到 low，这是代码的兜底，不代表卡顿已经解决。
2. 检查浏览器的硬件加速开关：Chrome/Edge 设置 → 系统 → **使用图形加速（Use graphics acceleration
   when available）** 打开，然后完全重启浏览器。也确认快捷方式没有被加上 `--disable-gpu`。
3. 看 `chrome://gpu` 的 **Driver Information / ANGLE**：
   - 正常独显/核显会显示具体厂商和型号（如 `ANGLE (NVIDIA, NVIDIA GeForce RTX ... Direct3D11 ...)`）。
   - 显示 `Microsoft Basic Render Driver`、`WARP`、`SwiftShader` 通常意味着没有可用的 GPU 驱动，
     或当前会话拿不到 GPU。

### 远程桌面 / 虚拟机为什么会退回软件渲染

Windows 的 RDP 会话、Hyper-V/VMware/Parallels 虚拟机、WSLg，以及显卡驱动缺失（只剩 Microsoft
Basic Display Adapter）时，系统往往没有把真实 GPU 暴露给浏览器；Chrome 会退回 WARP（D3D 软件
光栅化）或 SwiftShader。这不是网页能绕过的：代码只能识别并降档，无法凭空启用硬件加速。

可以尝试（按优先级）：

1. 在本机物理会话里打开，而不是 RDP/远程桌面；虚拟机则开启 GPU 直通/3D 加速。
2. 从 Intel / AMD / NVIDIA 官网更新显卡驱动（Windows Update 常常只给基础驱动），重启。
3. 确认浏览器硬件加速已开启且没有强制软件渲染的策略/启动参数。
4. 关闭其他占用 GPU 的应用（游戏、视频会议、另一份 3D 页面）。
5. 仍然只能软件渲染时，用 `?quality=low`，并在编辑器「显示 / 图形」里把像素比降到 1×、关闭
   Glow 或灯阴影，优先保证可操作。

代码不会承诺：它不能开启浏览器的硬件加速，也不能修复驱动/RDP/虚拟机。它做的是**检测、标注、
降档，并减少每帧工作量**。

## 4. 已避免的每帧开销

- **按需渲染**：没有变化时不画帧（角标显示 `—`）；`maxFps` 可再限制绘制频率。
- **阴影贴图缓存**：`shadowMap.autoUpdate = false`，只在模型变化后的前几帧、墙体移动或灯组变化时
  重画。太阳和灯具相对模型固定，镜头转动不会改变阴影贴图，因此**不再因为镜头停稳而重画一次全部
  阴影**（旧逻辑绑定月亮方向；月亮本身不投影）。
- **像素比**：默认最多 2×，low 档移动时 1×、静止后重画清晰帧；避免每帧重新分配后处理 target。
- **一个后处理 target**：low 档用四分之一分辨率的精简 bloom，high 档才用 UnrealBloom；target
  只在画布尺寸/像素比变化时重新分配，不每帧新建。
- **几何合并 / 灯光预算 / 灯光裁剪**：静态几何合并、熄灭的灯不进入 shader、照不到的灯跳过。
- **软件 GPU 自动降档**：避免软件光栅化器去跑完整泛光和 8 盏投影灯。

## 5. 灯亮度调参

所有灯具亮度参数集中在 `web/src/three/lights.js` 顶部的 `LAMP_TUNING`（有逐项注释），
`three/world.js` 的曝光和 bloom 也读同一对象，避免「灯暗了但泛光还在」这种不一致：

| 常量 | 当前值 | 作用 |
| --- | --- | --- |
| `gain` | 0.58 | 每个灯具 spot/point 的实际强度（房间照明与反射），类似「灯亮度」滑块 |
| `emissiveBase` | 0.33 | 灯体/灯罩全亮时的自发光 |
| `emissiveLevel` | 0.60 | 随亮度增加的自发光（`level^0.7`）；保持较低，避免灯体过曝成白点 |
| `hover` | 0.15 | 悬停/选中时的额外灯体高亮 |
| `exposure` | 0.94 | 全局 tone-mapping 曝光 |
| `bloomStrength` | 0.16 | 泛光叠加强度 |
| `bloomThreshold` | 1.15 | 触发泛光的 HDR 亮度；大于 1 可把墙面和反射排除在泛光之外 |
| `bloomKnee` | 0.5 | 阈值软边 |

调参时建议先看夜间、全灯打开：`?plan=demo&sun=215,-12`，进页面后应用 Bright 场景（或在
控制台执行 `__house.store.applyScene('bright')`）。用 `?lamp=0.6` 可以快速验证整体亮度的
滑块式效果，不必改代码。

## 6. 版本性能基线（M2.8）

本地可复现基准命令（使用 `web/harness.html` 自动跑完 `high` 与 `low` 两档 `world.bench(4)`）：

```sh
npm --prefix web run bench
```

在墙面平板 / 真实设备上记录基线时，在浏览器控制台执行：

```js
JSON.stringify(await window.__house.world.bench(4))
```

| 版本 | 设备 / GPU | 档位 | frameMed / cpuMed (ms) | calls | tris | fastShaders | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| v0.3.0-rc | Mac (Apple M2 ANGLE Metal, headless Chrome) | high | 16.6 / 1.0 | 159 | 62,542 | 3/4 | `fault: null`，无头 rAF 存在单次 1.2s 节流 |
| v0.3.0-rc | Mac (Apple M2 ANGLE Metal, headless Chrome) | low | 16.7 / 1.0 | 153 | 62,370 | 4/4 | `frameP90 17.6 ms`，`cpuP90 1.5 ms` |
| v0.3.0 | 墙面平板（待真机实测填入） | low | — | — | — | — | 升级到 v0.3.0 后按上方单行命令补充 |
