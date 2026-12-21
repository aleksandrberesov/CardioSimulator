# CardioSimulator

Shared project material for ECG Master 12x, the ECG simulator (called CardioSimulator in the source, repository and folder names). The app code is in separate repositories, one per platform.

| Folder | Contents |
| --- | --- |
| [Docs](Docs) | Concept, user manual, data structure, TCP protocol, 3D heart asset spec, plans |
| [Implementation](Implementation) | Functional spec, architecture, UX/UI schema, gap analyses, implementation plans |
| [Marketing](Marketing) | Booklet, promo material, SPA landing page, marketing reports |
| [Tools](Tools) | Content-packing, pathology, course, taxonomy, and dataset scripts |
| [shared](shared) | Cross-platform sources shared by all platform apps (`shared/3d/`, `shared/i18n/`, `shared/content/`, `shared/assets/`, `shared/tools/`) — [shared/README.md](shared/README.md) |

## Platform repositories

- [CardioSimulatorWin](https://github.com/aleksandrberesov/CardioSimulatorWin)
- [CardioSimulatorAndroid](https://github.com/aleksandrberesov/CardioSimulatorAndroid)
- [CardioSimulatorMac](https://github.com/aleksandrberesov/CardioSimulatorMac)
- [CardioSimulatorWeb](https://github.com/aleksandrberesov/CardioSimulatorWeb)
- [CardioSimulator-RobotServer](https://github.com/aleksandrberesov/CardioSimulator-RobotServer) — TCP server for the ECG device (Arm Linux board), in the `RobotServer` folder

On a dev machine, these repositories sit next to the folders above, inside the same `CardioSimulator` folder. This repository's `.gitignore` excludes them.
