# Third-Party Notices

Merdeka bundles or redistributes the following third-party software components as an external sidecar executable invoked in a separate process.

## Gemba/Skyscraper

- **Authors**: Lars Muldjord and Gemba (contributors)
- **License**: GNU General Public License v3.0 (GPLv3) — see [Skyscraper-GPLv3.txt](./Skyscraper-GPLv3.txt)
- **Upstream Repository**: https://github.com/Gemba/skyscraper
- **Pinned Version**: `3.21.2`
- **Corresponding Source**: The exact upstream source archive (`skyscraper-3.21.2-source.tar.gz`) used to build the bundled Skyscraper sidecar is published alongside every Merdeka release on GitHub Releases, and is also available directly from https://github.com/Gemba/skyscraper/archive/refs/tags/3.21.2.tar.gz.

## Qt 6

- **Copyright**: The Qt Company Ltd.
- **License**: GNU Lesser General Public License v3.0 (LGPLv3) / GNU General Public License v3.0 (GPLv3)
- **Website**: https://www.qt.io/
- **Distribution**: Qt 6 runtime libraries and plugins (`QtCore`, `QtGui`, `QtNetwork`, `QtSql`, `QtXml`, `imageformats`, `sqldrivers`, and TLS plugins) are dynamically bundled inside `Skyscraper.app` on macOS (via `macdeployqt`) and inside the official `Skyscraper.AppImage` on Linux.
