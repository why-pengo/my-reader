# my-reader

A dark-mode reader for my own documents, in OpenDyslexic, with size and spacing controls,
installed on the iPad's home screen. PDFs are converted to markdown and images with
[Docling](https://github.com/docling-project/docling) on my own machines; markdown files are
read as they are. It remembers the paragraph I stopped at.

Nothing goes to a third-party service.

## Run it

```sh
make setup     # dev tools, web app, .env
make up        # http://localhost:13020
make check     # format, lint, tests
make e2e       # Playwright (make install-e2e once)
```

`make` lists every target.
