# unframed

Export any Framer site to static HTML with a single command.

```bash
npx unframed https://your-site.framer.website
```

Renders every page in headless Chrome, captures the full DOM, strips the Framer badge, and writes static HTML files you can host anywhere.

## Usage

```bash
# Export entire site
npx unframed https://example.framer.website

# Custom output directory
npx unframed https://example.framer.website -o ./my-site

# Single page only
npx unframed https://example.framer.website --single-page

# Higher concurrency for large sites
npx unframed https://example.framer.website -c 5

# Debug mode
npx unframed https://example.framer.website --verbose
```

## Options

| Option | Default | Description |
|--------|---------|-------------|
| `<url>` | — | Framer site URL (required) |
| `-o, --output <dir>` | `./unframed-output` | Output directory |
| `-c, --concurrency <n>` | `3` | Max concurrent page renders |
| `-t, --timeout <ms>` | `120000` | Per-page timeout |
| `--single-page` | `false` | Only convert the given URL |
| `--viewport <WxH>` | `1440x1024` | Browser viewport |
| `--verbose` | `false` | Debug logging |

## How It Works

1. **Discover pages** — fetches `/sitemap.xml`, falls back to crawling homepage links
2. **Render** — opens each page in headless Chrome, waits for full render
3. **Capture** — grabs the complete rendered DOM exactly as the browser sees it
4. **Clean** — strips only the Framer badge and editor bar
5. **Rewrite links** — internal navigation rewritten for static hosting

The output is a pixel-perfect copy of your Framer site. All styles, fonts, images, and animations are preserved because the HTML is captured after Framer's runtime has fully rendered everything.

## Output

```
unframed-output/
├── index.html
├── about/
│   └── index.html
└── blog/
    ├── index.html
    └── post-1/
        └── index.html
```

## Notes

- Images and fonts still reference Framer's CDN — no assets are downloaded
- Framer's JavaScript is kept intact, so animations and interactions work
- The first run downloads Chromium (~170MB) via Puppeteer, then it's cached

## Requirements

- Node.js >= 18

## License

MIT
