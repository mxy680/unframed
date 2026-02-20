# unframed

Convert Framer websites to clean, static HTML.

Framer sites are React-based and can't be natively exported. **unframed** uses headless Chrome to render each page, strips out all JavaScript and Framer-specific artifacts, downloads assets locally, and outputs clean static HTML you can self-host anywhere.

## Quick Start

```bash
npx unframed https://example.framer.website
```

## Usage

```bash
# Basic — scrape entire site
npx unframed https://example.framer.website

# Custom output directory
npx unframed https://example.framer.website -o ./my-site

# Single page only
npx unframed https://example.framer.website --single-page

# Higher concurrency, skip assets
npx unframed https://custom-domain.com -c 5 --no-assets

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
| `--no-assets` | `false` | Skip downloading images/fonts |
| `--single-page` | `false` | Only convert the given URL |
| `--viewport <WxH>` | `1440x1024` | Browser viewport |
| `--verbose` | `false` | Debug logging |

## How It Works

1. **Discover pages** — fetches `/sitemap.xml`, falls back to crawling homepage links
2. **Render** — opens each page in headless Chrome, auto-scrolls to trigger lazy images
3. **Clean** — strips scripts, Framer badges, `data-framer-*` attributes, and other artifacts
4. **Download assets** — images, fonts, and CSS saved to `assets/` with collision-safe filenames
5. **Rewrite URLs** — all references updated to point to local files

## Output

```
unframed-output/
├── index.html
├── about/
│   └── index.html
├── blog/
│   ├── index.html
│   └── post-1/
│       └── index.html
└── assets/
    ├── images/
    ├── fonts/
    └── css/
```

## Requirements

- Node.js >= 18

## License

MIT
