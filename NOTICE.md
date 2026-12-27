# 3D-HNU license and third-party notices

3D-HNU © 2026 miao224 is distributed under [MITNC-1.0](./LICENSE).
Third-party software, datasets and assets retain their respective licenses.

The three campus chunks and four extracted prop models ship with their
[asset-specific credits](public/assets/credits/README.md), [license](public/assets/credits/LICENSE)
and [upstream notices](public/assets/credits/NOTICE.md). Keep these files with
the models. The in-game settings panel links to the credits.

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
