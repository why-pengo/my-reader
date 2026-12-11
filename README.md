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

## Production

Released tags run on m4mini's `prod` VM at `https://m4mini-prod.tailb7b45c.ts.net:14040`
(tailnet only), deployed from `~/dotfiles`:

```sh
make deploy APP=my-reader TAG=0.2.1     # a tag on main
make rollback APP=my-reader             # back to the previous tag
```

The contract is `deploy.yaml` and `docker-compose.prod.yml`; the deploy itself is dotfiles'
`deploy/README.md`. The database is the `my_reader_db` named volume; documents live in
`~/deploy/my-reader/data/docs` on the X9 share. That share is virtiofs: `chown` there is a
no-op (it stays uid 501), and the containers write to it as they are.
