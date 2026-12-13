# README diagrams

The Mermaid sources for the two diagrams in the top-level README, with light and dark themes in the product's colours.

| Source | Rendered |
|---|---|
| [readme-system.mmd](readme-system.mmd) | `../assets/system-light.png`, `../assets/system-dark.png` |
| [readme-payment.mmd](readme-payment.mmd) | `../assets/payment-light.png`, `../assets/payment-dark.png` |

Themes: [mermaid-light.json](mermaid-light.json) (page `#f8f8f6`, accent `#3668e8`) and [mermaid-dark.json](mermaid-dark.json) (page `#121211`, accent `#6e8bff`).

## Render

From the repository root, with [Mermaid CLI](https://github.com/mermaid-js/mermaid-cli) installed:

```sh
for n in system payment; do
  mmdc -i .github/diagrams/readme-$n.mmd -o .github/assets/$n-light.png \
       -c .github/diagrams/mermaid-light.json -b '#f8f8f6' -s 2
  mmdc -i .github/diagrams/readme-$n.mmd -o .github/assets/$n-dark.png \
       -c .github/diagrams/mermaid-dark.json -b '#121211' -s 2
done
```

If Mermaid CLI cannot find a browser, add `-p puppeteer.json`, where `puppeteer.json` names a local Chrome:

```json
{ "executablePath": "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "args": ["--no-sandbox"] }
```

## Banner

`../assets/banner-light.svg` and `banner-dark.svg` are the banner sources, with their fonts and art embedded. Render each to a 2560×1280 PNG with headless Chrome:

```sh
chrome --headless --hide-scrollbars --force-device-scale-factor=1 --window-size=2560,1280 \
  --screenshot=.github/assets/banner-light.png .github/assets/banner-light.svg
```
