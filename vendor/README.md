# Vendored files

Everything here is loaded from this folder at run time. Nothing is fetched from a CDN.
They are only loaded when someone opens "Preview and send" (see `js/pdf/make.js`).

| File | What | Version | License | Source |
| --- | --- | --- | --- | --- |
| `pdf-lib.esm.min.js` | pdf-lib, writes PDF files in the browser | 1.17.1 | MIT (`pdf-lib.LICENSE.md`) | `dist/pdf-lib.esm.min.js` from https://registry.npmjs.org/pdf-lib/-/pdf-lib-1.17.1.tgz |
| `fontkit.umd.min.js` | @pdf-lib/fontkit, lets pdf-lib embed TrueType fonts | 1.1.1 | MIT (`fontkit.LICENSE.md`) | `dist/fontkit.umd.min.js` from https://registry.npmjs.org/@pdf-lib/fontkit/-/fontkit-1.1.1.tgz |
| `fonts/Roboto-Regular.ttf`, `fonts/Roboto-Medium.ttf`, `fonts/Roboto-Bold.ttf` | Roboto, the font the reports are set in | 2.138 (unhinted) | Apache 2.0 (`fonts/LICENSE.txt`) | `roboto-unhinted.zip` from https://github.com/googlefonts/roboto/releases/download/v2.138/roboto-unhinted.zip |

Downloaded 2026-12-15. The files are unchanged copies. SHA-256 of the downloads:

    a7cc1eaf12e41e612a7be581162a63b18118aefc01e90f6a1f35347b1f324a1c  pdf-lib-1.17.1.tgz
    6dd0ae9209fce419b2ed76c97166863167b4df56d75fbe3c7f1d1e6e49c85867  fontkit-1.1.1.tgz
    70f64c718510a601fbcf752aafe644314dacaeb85474dc689c89787c4a72a728  roboto-unhinted.zip

The fontkit package carries no license file of its own; its `package.json` says `"license": "MIT"`
(author Andrew Dillon, a fork of fontkit by Devon Govett), so `fontkit.LICENSE.md` records that.
