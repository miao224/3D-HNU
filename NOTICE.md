# 3D-HNU license and third-party notices

3D-HNU © 2026 miao224 is distributed under [MITNC-1.0](./LICENSE).
Third-party software, datasets and assets retain their respective licenses.

The three campus chunks and four extracted prop models ship with their
[asset-specific credits](public/assets/credits/README.md), [license](public/assets/credits/LICENSE)
and [upstream notices](public/assets/credits/NOTICE.md). Keep these files with
the models. The in-game settings panel links to the credits.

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

## Campus and geographic data

- [DigitalHNU](https://github.com/RiverFloodCity/DigitalHNU) © 2026 RiverFloodCity.
  Its [MITNC-1.0 license](https://github.com/RiverFloodCity/DigitalHNU/blob/main/LICENSE)
  is identified as `LicenseRef-MITNC-1.0`. The license contains an exclusion
  covering specified Anthropic parties and systems. Preserve its copyright,
  permission notice and Section 2 when redistributing covered material, and
  retain the original license with any imported work.
- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
  OpenStreetMap data is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
  Provide visible attribution and account for share-alike terms when distributing
  derivative databases. See the [OSMF attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines).
- [Copernicus WorldDEM-30 (GLO-30)](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)
  terrain source credit follows. Use the provider's modified-data notice when
  distributing adapted terrain.

  > © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved

## Models and materials

- [Poly Haven](https://polyhaven.com/license) provides models, textures and HDRIs under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- [Tevy](https://tevy.dev/) provides web-ready models, skies and materials under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

## Software

The production build writes the licenses of bundled dependencies to
`dist/dependency-licenses.md`. Include this file when publishing `dist/`.
Installed versions are recorded in [package-lock.json](package-lock.json).

## Visual enhancement assets

The facade-contact, paving-field, and peach-shore textures are generated offline from the shipped DigitalHNU geometry. They retain the DigitalHNU notices above. The greenery atlas and stone grain are procedural materials. Reproduction scripts are in `scripts/blender`; no private reference photos or external image files are included in these new textures.
