# Atom's website

The website for [Atom](https://github.com/atomlangorg/atom), at <https://atomlang.org>, where you can try the language in your browser.

It's a static site: everything in [`site`](site) is served as it is. JavaScript is only used by the playground, and its compiler is only downloaded once someone is about to use it.

- `site/index.html` and `site/style.css` are the page.
- `site/playground.js` is the editor, and shows what programs give.
- `site/worker.js` compiles and runs programs, away from the page so they can't freeze it.
- `site/atom.wasm` is Atom's compiler, built from [`compiler`](compiler). It turns a program into another WebAssembly module, which the browser runs.

## Running it

Serve `site` with anything that serves `.wasm` files as `application/wasm`, such as:

```sh
python3 -m http.server --directory site
```

When deploying it, make sure `atom.wasm` is compressed, which makes it about a quarter of the size.

## Updating the compiler

`atom.wasm` is committed, so deploying the site doesn't need Rust. To use a newer version of Atom, change `rev` in `compiler/Cargo.toml`, then run:

```sh
rustup target add wasm32-unknown-unknown
(cd compiler && cargo update -p atom && cargo test)
./build.sh
```

The tests check that every program in the page still compiles.

## License

The website uses the [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) license. See [LICENSE](LICENSE) for details.
