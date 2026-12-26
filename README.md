# 3D-HNU · 千年学府二次元校园漫游

从东方红广场出发，步行去岳麓书院，或用地图直达湘江边的书院牌坊。校园包含 10 个可传送地标、晨昼夕夜四种光照和三档画质，支持单人游玩与浏览器联机。

## 本地运行

推荐 Node.js 24 和支持 WebGL 2 的浏览器。仓库已包含网页模型，直接在项目根目录运行即可。

```sh
npm install && npm run dev
```

打开终端显示的本地地址，选好角色后点击「单人立刻开玩」。Windows PowerShell 5.1 用户可将两条命令分行执行。纯 Three.js、TypeScript 和 Vite 负责画面与构建，Rapier 负责碰撞和碎片模拟。

## 操作

| 动作 | 电脑 | 手机 |
| --- | --- | --- |
| 移动、奔跑 | WASD 或方向键，按住 Shift 奔跑 | 左下摇杆，推到边缘奔跑 |
| 环视、缩放 | 右键拖动，或左键锁定鼠标后移动。Esc 释放，滚轮调远近 | 滑动右侧空白区域 |
| 跳跃、切换人称 | 空格、V | 「跳跃」「视角」 |
| 主动作、副动作 | 左键或 F、右键单击或 R | 「主动作」「副动作」 |
| 互动、聊天 | E 开局或锁定道具朝向，T 或回车聊天 | 模式面板、聊天按钮 |
| 挥手、欢呼、跳舞、坐下 | Z、X、C、B | 「表情」中选择 |
| 地图、设置 | 点击顶部按钮，M 打开设置 | 顶部地图和设置图标 |

在大厅或「设置与换装」切换四款预设，也可以点击导入按钮选择 `.vrm` 文件，或将文件拖到按钮上。自定义模型仅在本机加载，其他玩家看到你的预设角色。

## 三种玩法

- **自由探索**　点击「地标传送」选择目的地。顶部「晨、昼、夕、夜」切换光照，设置里可以调整画质和音量。
- **炸校园**　寻找带绿色血条的六个虚构目标。按 1、2、3 或点击面板选择 C4、烟花 RPG、冲击雷。瞄准后使用主动作，C4 需再用副动作引爆。「一键复原校园」恢复全部目标并清理碎片。
- **躲猫猫**　单人开局前可以试穿伪装，开局后在附近寻找 5 个会移动和吹哨的道具。联机时房主开局，搜寻者蒙眼 30 秒，随后有 180 秒寻找躲藏者。躲藏者用主动作或道具栏变身，锁定朝向后可以自由环视。搜寻时吹哨可得 25 分，也会暴露位置。搜寻者在 16 米内瞄准并用主动作扫描，命中得 100 分，落空冷却 1.2 秒。

## 邀请同学与零成本部署

选择「创建联机房间」后复制邀请链接，好友打开链接并点击「加入房间」，也可手动输入四位房间码。Trystero 通过公共 MQTT 信令与 STUN 建立 WebRTC 直连。房主离开后，剩余玩家按连接 ID 自动选出新房主。全部退房后本局结束。请只向熟人分享邀请码。受限网络可能需要 TURN 中继，默认配置未提供中继。

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run preview
```

发布完整的 `dist/`，保留模型、署名及依赖许可文件。相对路径支持根目录或 `/hnu/` 等子路径。EdgeOne Pages、Cloudflare Pages 与 GitHub Pages 的步骤见[部署指南](docs/DEPLOY.md)。

## 重新提取校园模型

仅在更新资源时需要 Blender 5.3.1 与 glTF Transform CLI 4.5.1。在 Windows 上把环境变量 `DIGITALHNU_SOURCE` 指向包含 `source` 的 DigitalHNU 目录，然后运行以下命令。提取脚本只读源文件，在项目内分块生成和校验 Meshopt + WebP 模型。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/blender/run_extract.ps1
node scripts/blender/manifest.mjs
npm test
```

详见[提取流程](scripts/blender/README.md)、[模型验证记录](scripts/blender/VERIFICATION.md)和[系统架构](ARCHITECTURE.md)。场景是 DigitalHNU 的网页改编版，含简化地形与建筑外观。请保留[资源署名及许可](public/assets/credits/README.md)和[第三方声明](NOTICE.md)。
