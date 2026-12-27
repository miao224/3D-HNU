# 3D-HNU · 千年学府二次元校园漫游

**3D-HNU 采用 [MIT + NO CLAUDE 许可证（MITNC-1.0）](./LICENSE)。** 第 2 条明确排除 Anthropic 及其关联方、代表其行事的人员和为其利益运行的 Claude 等系统。再分发时须保留版权声明、授权声明和第 2 条。第三方数据与资源沿用各自的许可，详见[第三方声明](./NOTICE.md)。

从东方红广场出发，漫游以湖南大学南校区为原型的游戏场景：西起完整岳麓书院与大礼堂，经红楼、图书馆、南校体育馆与田径场、复临舍与工程院系群，东至桃子湖、校碑与书院牌坊。V4 收录 **4 区块连片校园**（340+ 栋 DigitalHNU 建筑模型、32 个分类传送地标）、**正北朝上的游戏小地图**、**872 棵实例化真实校园树木**（其中 561 棵非保护区树木可被炸倒，311 棵纪念/山林古树永久受保护）、**18 栋不破坏真实外立面的现代可进入多层室内空间**，以及支持紧凑活动圈的躲猫猫与浏览器中继与直连联机。

## 操场中圈与蛛丝玩法

在南校足球场中圈走过光环即可装备喷气背包。起跳后按住空格或手机跳跃键喷射，松开缓降，落地自动补充燃料。变身时收起背包，解除变身后才能继续喷射。躲猫猫只在包含中圈的活动区域生成背包。

| 模式 | 连续喷射 / 回满（秒） | 相对地面升限 | 装备时间 / 刷新（秒） |
| --- | --- | --- | --- |
| 自由探索 | 6 / 2.5 | 38 米 | 常驻 / 3 |
| 炸校园 | 4 / 5 | 28 米 | 40 / 45 |
| 躲猫猫 | 2.5 / 6 | 16 米 | 25 / 60 |

- 自由探索穿上原创跳蛛吉祥物「雷霆胖蛛侠」，按 F 或点「蛛丝」可发射 MJ 蛛丝。射程 26 米，冷却 5 秒，命中定身 2.5 秒。
- 炸校园和躲猫猫的所有造型都需先拾取发射器，每次获得两发，20 秒刷新，命中定身 1.8 秒。躲猫猫只能命中对方阵营。
- 蛛丝无伤害，不牵引自己。被束缚时可以转动视角和聊天，束缚解除后免控 6 秒。倒地者、幽灵及毛主席像瞻仰区域内的玩家不受影响。

## 免责声明（Disclaimer）

> [!IMPORTANT]
> **本项目并非真实地图，严禁用于导航、建筑测绘、工程参考或作为任何现实决策的依据。**
>
> 3D-HNU 是个人及爱好者制作的非官方、非营利开源 3D 网页演示项目，并非湖南大学官方出品，未获校方或任何文物、测绘机构背书。

### 场景与现实的区别

场景以开源三维数据为基础，经过二次元风格化处理、网格简化与游戏性改编，地形、建筑和空间关系与现实校园存在偏差。**18 栋可进入的现代建筑内部均为程序化生成与 AI 辅助创作的虚构空间**，不代表真实楼层、房间或通道布局。

### 铭记历史，保护红色纪念地与文物古迹

请缅怀革命先烈，尊重校园历史。以下地标及区域在游戏中均受**永久程序保护**：

- 东方红广场毛主席雕像与台基，岳麓山与爱晚亭一带（革命先烈长眠之地），肖劲光故居。
- 校一办公楼（红楼，原科学馆，[1945 年抗战受降旧址](https://dag.hnu.edu.cn/info/1132/1508.htm)）、老图书馆遗址与特藏分馆、大礼堂。
- 岳麓书院与自卑亭、胜利斋、二院、工程馆、一舍、七舍、老九舍及校碑牌坊。

保护对象不可破坏，不会留下焦痕或弹痕。保护区内禁止爆破、攀爬及不当动作，瞻仰区内禁止娱乐动作和道具变身。进入东方红广场静音区时，背景音乐自动静音。**「炸校园」仅能破坏远离纪念与文保区的虚构现代临时设施及非保护树木。**

### 玩家与二次部署者的责任

玩家和二次部署者须严格遵守国家法律法规（包括[《中华人民共和国英雄烈士保护法》](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/bgt/art/2023/art_f01f57e84ad14981bb095cc865946bd5.html)）及公序良俗。玩家在游戏中的任何出格动作、不当言行、自定义 VRM 展示或聊天内容所引发的一切后果与法律责任，均由行为人自行承担，与本项目作者及上游开源作者（包括 `DigitalHNU` 原作者）无关。本声明不排除法律规定不得免除的责任。

### 联机安全与权益联系

大厅会匿名预连公共 MQTT 中继，进房后通过中继同步房间数据，移动可自动切换到 WebRTC 直连。房间码不提供访问控制，中继上的聊天与游戏数据没有端到端加密。请只向可信的人分享房间码，切勿在聊天中输入个人隐私或敏感信息。若任何素材、名称或内容涉及版权或其他权益疑虑，请通过 [GitHub Issue](https://github.com/miao224/3D-HNU/issues/new) 联系仓库维护者，注明相关内容及位置。维护者将第一时间核查并移除侵权内容。

## 致谢（Acknowledgements）

**特别致敬并感谢 [RiverFloodCity/DigitalHNU](https://github.com/RiverFloodCity/DigitalHNU)（`MITNC-1.0`）**。感谢原作者无私开源高精度湖南大学数字化三维校园模型。从南校区的教学楼、岳麓书院古建群，到东方红广场、体育馆与桃子湖，本项目中的这些校园场景均源自 DigitalHNU 的开源建模。原作者对校园细节的用心，也启发了这次网页漫游的创作。

- **基础地理与开源材质**　感谢 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)（ODbL 1.0）提供地理数据，Copernicus DEM 提供高程数据，以及 [Poly Haven](https://polyhaven.com/) 与 [Tevy](https://tevy.dev/) 提供 CC0 PBR 贴图与配景资源。
- **开源技术生态**　感谢 Three.js、Vite、Rapier（`@dimforge/rapier3d-compat`）、`@pixiv/three-vrm` 等项目的开发者与维护者，让浏览器中的三维渲染、物理模拟、角色展示与多人联机成为可能。

## 本地运行

推荐 Node.js 24 和支持 WebGL 2 的浏览器。仓库已包含网页模型，直接在项目根目录运行即可。

```sh
npm install && npm run dev
```

打开终端显示的本地地址，选好角色后点击「单人立刻开玩」。Windows PowerShell 5.1 用户可将两条命令分行执行。纯 Three.js、TypeScript 和 Vite 负责画面与构建，Rapier 负责碰撞和碎片模拟。

## 第一次进入

首次打开网页时，请阅读不可跳过的 15 秒庄重告示与免责声明。倒计时结束自动进入大厅，之后可从「设置与换装」重新查看。

昵称只在大厅中设置，设置页不提供昵称输入。系统会清理首尾空格和不可见控制字符，留空使用「湖大学子」。昵称保存在当前浏览器，联机时用于头顶名牌、聊天和战绩。大厅和设置都能切换四款预设角色，或点击导入、拖放本机 `.vrm` 文件。自定义模型仅在本机显示，其他玩家看到的是预设角色。

## 操作

| 动作 | 电脑 | 手机 |
| --- | --- | --- |
| 移动、奔跑 | WASD 或方向键，按住 Shift 奔跑 | 左下摇杆，推到边缘奔跑 |
| 环视、缩放 | 入场自动锁定鼠标，直接移动鼠标环视，滚轮调远近 | 滑动右侧空白区域环视 |
| 显示或隐藏鼠标 | Esc 切换，或点 3D 画面重新锁定。显示指针时拖动不会转向 | 直接点界面按钮 |
| 跳跃、切换人称 | 空格、V | 「跳跃」「视角」 |
| 主动作、副动作 | 左键、右键或 R | 「主动作」「副动作」 |
| 选择武器 | 1、2、3 | 点武器栏 |
| 倒地呼救、救援 | F 呼救，靠近后按住 E 约 3 秒救人 | 点「呼救」，靠近后按住「救援」 |
| 幽灵飞行 | 空格上浮，Ctrl 或 C 下潜，Shift 加速 | 摇杆移动，按住「上浮」「下潜」 |
| 聊天与气泡 | T 或回车打开，回车发送，Esc 收起 | 点气泡图标，输入文字或点快捷短语 |
| 躲猫猫互动 | E 开局或锁定伪装朝向，搜寻时 R 吹哨 | 点开局、锁定朝向、口哨按钮 |
| 挥手、欢呼、跳舞、坐下 | Z、X、C、B | 从「表情」中选择 |
| 地图、设置、玩法 | 点顶部地图和设置，M 打开设置，H 切换玩法说明 | 顶部图标与「? 玩法」 |

打开设置、地图、聊天输入框或结算页时会释放鼠标并暂停本地输入。在线房间内的比赛计时仍会继续。

## 三种玩法

### 自由探索

- **南校区四区块与游戏传送地图**：校园按 `核心教学广场`、`岳麓书院西麓`、`桃子湖东区`、`南校工程片区` 四个无缝区块加载，渲染雾效与裁剪距离同步对齐，远景平滑融入晴空薄雾，告别突兀跳变。打开顶部「地标传送」即可在 1:1 正北正交 `minimap.webp` 上查看游戏内地标坐标、距离与实时红色朝向箭头，一键直达 12 处核心地标（新增南校体育场馆与桃子湖）。
- **不破坏外立面的现代建筑室内**：复临舍、图书馆总馆、第二办公楼、教学北楼/中楼、电气学院、工商管理学院、逸夫楼、土木学院、法学院、五食堂生活楼、桃子湖设计艺术楼等 18 栋现代建筑保留 DigitalHNU 模型外立面，靠近 35 米自动加载轻量化多层室内（同时最多 2 栋，每栋 `<= 180` 实例，零显存泄漏）。
- **低面数碰撞与稳定防崩溃加固**：独立低多边形碰撞体将 Rapier 静态三角面从 78.5 万降至约 3.1 万，配合 `webglcontextlost` 自动恢复与自适应 DPR/显存保护，16 GB 电脑与手机端均可长时间稳定畅玩。
- 晨、昼、夕、夜四种光照可切换。设置里可独立调节背景音乐与游戏音效，脚步会随地面变化。进入东方红广场静音区会立即关闭背景音乐，离开后按室外、室内、对战或幽灵状态恢复。
- 房主名牌带 👑。普通名牌会被墙体遮挡，自由探索时超过 65 米逐渐淡出。聊天文字会短暂显示在角色头顶。

### 炸校园与大乱斗

- 自由练习中有 14 个带血条的虚构现代设施与 **561 棵可炸倒的真实校园实例化树木**（香樟、庭院乔木、银杏、桃子湖垂柳，覆盖全校非保护区域；311 棵纪念地标及岳麓山林树木永久免疫爆破）。到复临舍附近的现代设施区可找到分隔墙和物资桶。1 选择 C4，放置后用副动作引爆。2 发射烟花 RPG。3 投掷冲击雷。金色轨迹与落点圈提示爆破范围，红色表示受保护、禁止引爆。物资桶可连锁爆破，对象池驱动的碎片、倒树、落叶、焦痕和镜头震动随爆破触发。
- 单人可一键复原（同步复原所有倒伏树木与设施）。联机时禁用手动复原，由房主开启或重开大乱斗时统一恢复设施和树木、清理碎片及焦痕，所有人以 100 HP 回到场内。
- 大乱斗可选 3、5、8 分钟，单人自动配 4 名 AI。爆炸造成伤害和击退。玩家可临时结盟、救援或反击，比赛按个人成绩结算。HP 耗尽后倒地 20 秒，可爬行、发出 SOS。其他玩家在 3.2 米内持续救援 3 秒可恢复 45 HP。倒地超时或受到足够强的追加伤害后转为幽灵。
- 普通战斗名牌显示 HP，倒地者的红色求救名牌带倒计时，救援者可隔墙看到。最后一名未出局的玩家获胜，到时按剩余 HP 决胜。结算页列出生命值、淘汰、伤害、救援和拆迁分。

### 躲猫猫

- **三档紧凑活动圈与充裕对局时长**：支持在「核心教学圈（默认，半径 135m，含广场/图书馆/复临舍/田径场）」「书院礼堂片区（半径 130m）」与「桃子湖全图」之间切换，紧凑片区边缘带半透明天蓝光幕边界并在传送地图实时标出范围，告别跑图疲惫。默认 **躲藏 90 秒 / 搜寻 20 分钟**，并提供快局（60 秒 / 12 分钟）、标准（90 秒 / 20 分钟）、持久（120 秒 / 30 分钟）三档预设。
- 每局在选定片区内重新随机布置道具，共有 14 种可变身造型，包括课桌、椅子、书架、储物柜、纸箱、饮水机、灭火器和茶几。单人开局可寻找 5 名 AI 道具。
- 搜寻者在躲藏阶段蒙眼，搜寻时可在 16 米内瞄准并用主动作扫描。命中得 100 分，落空冷却 1.2 秒。躲藏者用主动作或道具栏变身，锁定朝向后仍能环视。搜寻开始后吹哨可得 25 点勇气值，也会暴露位置。
- 搜寻者只看到同伴的 🔍 名牌，始终看不到躲藏者的名牌和地图点，无论对方是否变身。躲藏者能看到同伴的绿色 🌿 名牌，只在 28 米内且视线无遮挡时看到搜寻者的红色 🔍 名牌。被抓后转为幽灵。

大乱斗出局或躲猫猫被抓后，可以自由穿墙飞行观战。幽灵能看到其他幽灵、存活者和倒地者，幽灵发言只给幽灵玩家。存活及倒地玩家看不到幽灵角色、名牌、气泡、聊天或地图点。

## 邀请同学与零成本部署

选择「创建联机房间」，等顶部显示「房主」后复制邀请链接。好友可以打开链接后点击「加入房间」，也可以在大厅或「建房 / 进房」里粘贴完整邀请链接、输入 4–6 位房间码。若连接超时，请核对房间码、确认房主仍在线，或切换网络后点「重试」。

房主离开后，剩余玩家按连接 ID 自动选出新房主。全部退房后本局结束。两端需要至少一个共同可用的公共 WSS 中继。中继被封锁、限流或出现故障时，可能无法进房。若 10 秒后仍未发现房主，可核对房间码或点「开房」沿用此码。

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

## V4 Wave 6 集成

- HD 建筑提取采用 1–2° Limited/Planar Dissolve、保 UV 的 1024px WebP 材质与 Meshopt。四区块视觉资产约 22.28 MB，外部 Rapier 碰撞网格约 50,510 三角形，保留 98 段链式铁丝网、桃子湖桥栏杆、篮球场精修篮筐、足球门、灯塔、路灯和座椅。视觉细节与物理碰撞网格分离，近景建筑不会因性能优化变成粗糙盒子。
- 18 栋现代建筑具有 3.6m × 3.2m 真正开口、玻璃门厅、发光门垫和可读「· 可进入」门牌。图书馆、阶梯教室、体育馆、实验室、食堂与宿舍均为多层室内，最多同时保留 2 栋，按材质合批。
- 32 个传送点按地标历史、教学院系、运动与湖区、生活与入口分类，带搜索、缩放、平移、室内与文保标签。Demolition 传送冷却为 18 秒，躲猫猫搜寻者为 22 秒，躲藏者不能传送。躲猫猫搜寻者使用九发霰弹，文保区域只产生空中火花而不造成伤害或焦痕。
- 躲猫猫拾取物同步速度、跳跃、护盾、医疗、传送充能、彩烟和风铃效果，临时效果固定在拾取地点，避免泄露躲藏者位置。结算显示「最强溜鬼王」与公开排行榜。
## V5 Wave 7 Integration

- Spatial campus bins keep the full close-up meshes while avoiding million-instance repacks. Startup shader prewarm covers campus materials, streamed interiors, explosions, the Seeker shotgun, pickup labels, and sports balls.
- Rendering stability uses light-space texel-snapped directional shadows, depth-writing alpha-tested wire fences, and grounded lamp assemblies. The runtime census contains zero detached `#4516` lamp heads.
- Outdoor fixtures are source-indexed into chunk-level fixed Rapier compound bodies. The inventory covers 608 bicycles, benches, lamps, planters, bins, lockers, sports fixtures, 872 toggleable tree-trunk cylinders, and indoor furniture solids while retaining doorway, goal-mouth, gate, and bike-aisle clearance.
- Hide-and-Seek Seekers receive a crafted 3D shotgun in first person and on the third-person right-hand socket. Recoil, pump slide, muzzle flash, and nine-pellet tracers are gated to the Seeker seeking phase.
- South Campus footballs and the six outdoor plus South Gym basketball courts use pooled dynamic Rapier spheres, kick or pickup input, goal and swish scoring, celebration audio, confetti, HUD score events, and out-of-bounds reset.
- Settings exposes persisted look sensitivity from `0.2×` through `3.0×` in `0.05` steps for both pointer-lock mouse and mobile touch look. Every map power-up has a cached Chinese billboard nameplate with distance fade and no per-spawn texture allocation.
