# Document typefaces

The generated PDFs embed subsets of these local fonts. The server resolves them under `public/fonts` in the web package. Keep the font files and their SIL Open Font License texts together in a deployment.

| PDF file | Source in this directory | Static weight |
| --- | --- | --- |
| document-display.ttf | dm-sans-latin-standard-normal.woff2 | 675 |
| document-medium.ttf | inter-latin-wght-normal.woff2 | 620 |
| document-regular.ttf | inter-latin-wght-normal.woff2 | 440 |
| document-mono.ttf | ibm-plex-mono-latin-500-normal.woff2 | 500 |

Use FontTools with Brotli support to load the WOFF2 sources. For each variable font, use `fontTools.varLib.instancer.instantiateVariableFont` to pin the listed weight and all other axes to their defaults. Set `font.flavor = None` and save as TTF. Static instances let PDFKit subset each document without loading variable WOFF2 fonts at runtime.

The Japanese text fallback is `files/noto-sans-jp-japanese-400-normal.woff` from `@fontsource/noto-sans-jp@5.3.2`, copied unchanged as `document-ja.woff`. See `noto-sans-jp-LICENSE.txt`.
