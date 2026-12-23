# Atom's website

The website for [Atom](https://github.com/atomlangorg/atom), at <https://atomlang.org>, where you can try the language in your browser.

It's a static site: everything in [`site`](site) is served as it is. JavaScript is only used by the playground, and its compiler is only downloaded once someone is about to use it.

- `site/index.html` and `site/style.css` are the page.
- `site/playground.js` is the editor. It runs programs as they're changed, and shows what they give and any errors in them.
- `site/worker.js` compiles and runs programs, away from the page so they can't freeze it.
- `site/atom.wasm` is Atom's compiler, built from [`compiler`](compiler). It turns a program into another WebAssembly module, which the browser runs.
- `site/bakbak-one.woff2` is the [Bakbak One](https://fonts.google.com/specimen/Bakbak+One) font with only the characters that English needs, so it's small. It uses the SIL Open Font License, in `site/bakbak-one-license.txt`.

## Running it

Serve `site` with anything that serves `.wasm` files as `application/wasm`, such as:

```sh
python3 -m http.server --directory site
```

## Deploying it

The site is ready for [Cloudflare Pages](https://pages.cloudflare.com). Connect this repository to a Pages project with no framework preset, an empty build command, and `site` as the build output directory, which is also set in `wrangler.toml`. The `name` there should be the same as the project's.

Pages compresses `atom.wasm`, which makes it about a quarter of the size. If you deploy the site anywhere else, make sure that it's compressed there too.

## Updating the compiler

`atom.wasm` is committed, so deploying the site doesn't need Rust. To use a newer version of Atom, change `rev` in `compiler/Cargo.toml`, then run:

```sh
rustup target add wasm32-unknown-unknown
(cd compiler && cargo update -p atom && cargo test)
./build.sh
```

The tests check that all the code in the page still compiles.

## License

The website uses the [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) license. See [LICENSE](LICENSE) for details.
