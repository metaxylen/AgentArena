# Fonts

Vendored so the pages load no font from a CDN. Each file is the Latin subset from the
[Fontsource](https://fontsource.org) npm packages, as woff2. `main.css` declares them with
`font-display: swap`, so text shows in a fallback font until they load.

| File | Family | Use | Licence |
|---|---|---|---|
| `barlow-condensed-latin-{500,600,700}-normal.woff2` | Barlow Condensed | headings, labels | SIL OFL 1.1, `OFL-barlow-condensed.txt` |
| `inter-latin-wght-normal.woff2` | Inter (variable weight) | body text | SIL OFL 1.1, `OFL-inter.txt` |
| `jetbrains-mono-latin-wght-normal.woff2` | JetBrains Mono (variable weight) | numbers, code | SIL OFL 1.1, `OFL-jetbrains-mono.txt` |

The five files add up to about 155 KB.
