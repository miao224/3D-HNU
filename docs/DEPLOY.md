# 3D-HNU 0 元公网部署

使用 Node.js 24，在仓库根目录执行以下命令。打开预览地址，确认能进入大厅和单人模式。

```sh
npm ci
npm run build
npm run preview
```

任选下列一个免费方案，发布完整的 `dist/`（含资源、清单与 `dependency-licenses.md`）。Vite 已启用相对路径，可部署到子目录。公网请用 **HTTPS**。单人模式不连接信令服务，联机无需自建游戏服务器。

## 腾讯云 EdgeOne Pages 免费版（国内优先推荐）

1. 在 [EdgeOne Pages / Makers](https://pages.edgeone.ai/zh/document/importing-a-git-repository) 开通免费版，导入 Git 仓库，生产分支选 `main`。
2. 按[构建指南](https://pages.edgeone.ai/zh/document/build-guide)选择 Node.js 24、仓库根目录，安装命令填 `npm ci`，构建命令填 `npm run build`，输出目录填 `dist`。开始部署。
3. 面向国内同学，可优先测试中国大陆可用区。含大陆节点的自定义域名须备案，未备案的域名可选不含大陆的全球可用区。实际访问速度取决于网络和所选区域。[域名与加速区域说明](https://pages.edgeone.ai/zh/document/domain-overview)
4. 大陆网络访问平台默认域名时需使用控制台「预览」生成的链接，链接有效期为 3 小时。临时体验可分别分享有效预览链接和房间码，长期分享宜使用已配置的自定义域名。[免费额度限制](https://pages.edgeone.ai/zh/document/billing-free-plan)和域名费用需分开考虑。

## Cloudflare Pages

在 Workers & Pages 中选择 Pages，按[Git 集成指南](https://developers.cloudflare.com/pages/get-started/git-integration/)导入仓库。生产分支选 `main`，构建命令填 `npm run build`，输出填 `dist`，构建环境变量设为 [`NODE_VERSION=24`](https://developers.cloudflare.com/pages/configuration/build-image/)。[单文件上限为 25 MiB](https://developers.cloudflare.com/pages/platform/limits/)，大模型需分块。

也可选择[直接上传](https://developers.cloudflare.com/pages/get-started/direct-upload/)。项目名需与 [wrangler.toml](../wrangler.toml) 一致，首次使用先创建项目。直接上传项目不能原地切换为 Git 集成。

```sh
npx wrangler pages project create 3d-hnu-campus --production-branch main
npx wrangler pages deploy dist --project-name 3d-hnu-campus --branch main
```

## GitHub Pages

[GitHub Free 支持公开仓库](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)。进入 Settings → Pages → Build and deployment，将 Source 设为 **GitHub Actions**。推送到 `main` 或在 Actions 手动运行[发布工作流](../.github/workflows/deploy-pages.yml)。构建任务上传 `dist`，部署任务显示站点地址。[工作流权限说明](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## 邀请同学与房主移交

1. 在公网地址打开大厅，选「创建联机房间」，点击顶部的复制图标。邀请链接形如 `https://example.org/3D-HNU/?room=HNU2`，会保留站点路径并去掉其他查询参数。
2. 同学打开链接后核对高亮房间码，点击「加入房间」。也可在大厅或游戏顶部的「建房 / 进房」里粘贴完整链接或输入 4–6 位房间码。双方人数更新后，用聊天和切换时段验证同步。只向熟人分享，房间码不提供访问控制。自定义 VRM 仅在本机加载。
3. [Trystero](https://github.com/dmotz/trystero/blob/main/docs/api.md) 通过公共 MQTT WSS 发现同伴，借助 STUN 建立 WebRTC 直连。实际延迟取决于双方网络。若一直等不到房主，先核对房间码和在线状态，再尝试切换 Wi-Fi 或热点。受限网络可能需要 [TURN 中继](https://webrtc.org/getting-started/turn-server)，默认免费配置没有 TURN。
4. 房主离开或心跳超时后，剩余同学按连接 ID 字典序选出新房主。新房主递增版本号，立即广播最近的完整快照，延续模式、时段、破坏状态和躲猫猫回合及积分。所有人离开后，对局不保留。

## 未来接入 Colyseus 权威服

实现 [`ITransport`](../src/types/network.ts)，通过 `createNetworkManager(bus, transport)` 注入。将 `connect` 映射到加入 [Colyseus Room](https://docs.colyseus.io/room)，返回服务端分配的玩家 ID。用 `TransportHandlers` 上报在线成员和可信发送者，用 `send` 转发动作、聊天和姿态，`disconnect` 解除订阅并离房。

独立权威服还需将动作裁决、快照版本和断线恢复交给服务端。在房间管理逻辑中固定服务端为唯一权威，创建者也作为客户端加入，断线时重连并请求完整快照，停用浏览器间的房主选举。现有 UI 和事件协议可以复用，服务器运行成本另计。
