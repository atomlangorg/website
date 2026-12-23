/*
 * Copyright 2026 George Elsham
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

//! Atom's compiler, built for WebAssembly, for the playground to call from
//! `site/worker.js`.
//!
//! The source goes in through the memory at `source`, and what `compile` gives
//! comes out through the memory at `output`. That needs no JavaScript bindings.

use std::cell::RefCell;

use atom::{Diagnostic, SourceFile, ir::IntWidth, wasm};

/// Most computers have 64-bit pointers, so `Int` is as wide here as it would
/// be if the program was built for one.
const POINTER_WIDTH: IntWidth = IntWidth::Bits64;

thread_local! {
    static SOURCE: RefCell<Vec<u8>> = const { RefCell::new(vec![]) };
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(vec![]) };
}

/// Makes room for `length` bytes of UTF-8 source, giving where to write them.
#[unsafe(no_mangle)]
extern "C" fn source(length: usize) -> *mut u8 {
    SOURCE.with_borrow_mut(|source| {
        source.clear();
        source.resize(length, 0);
        source.as_mut_ptr()
    })
}

/// Compiles the source as a program's only file, giving how many bytes the
/// output is. It's a WebAssembly module if that's positive. If it's negative,
/// it's that many bytes of the errors found, which `write_errors` describes.
#[unsafe(no_mangle)]
extern "C" fn compile() -> isize {
    let source = SOURCE.with_borrow(|source| String::from_utf8_lossy(source).into_owned());
    let (output, is_module) = match build(source) {
        Ok(module) => (module, true),
        Err(errors) => (errors.into_bytes(), false),
    };
    let length = output.len() as isize;
    OUTPUT.set(output);
    if is_module { length } else { -length }
}

/// Where the output of the last `compile` is.
#[unsafe(no_mangle)]
extern "C" fn output() -> *const u8 {
    OUTPUT.with_borrow(|output| output.as_ptr())
}

fn build(src: String) -> Result<Vec<u8>, String> {
    let file = SourceFile {
        path: vec!["main".to_string()],
        src,
    };
    let files = std::slice::from_ref(&file);
    match atom::check(files, POINTER_WIDTH) {
        Ok(program) => Ok(wasm::compile(&program, POINTER_WIDTH)),
        Err(errors) => Err(write_errors(&file, &errors)),
    }
}

/// Writes each error as the file it's in, where it starts and ends, then its
/// message, all separated by null characters. The start and end are empty if
/// it isn't about somewhere in `file`, and are otherwise in UTF-16 code units,
/// like indexes into JavaScript's strings.
fn write_errors(file: &SourceFile, errors: &[Diagnostic]) -> String {
    let utf16_index = |byte: usize| file.src[..byte].encode_utf16().count().to_string();
    let fields: Vec<_> = errors
        .iter()
        .flat_map(|error| {
            let span = error.span.clone().filter(|_| error.file == file.name());
            let [start, end] = match span {
                Some(span) => [span.start, span.end].map(utf16_index),
                None => [String::new(), String::new()],
            };
            [error.file.clone(), start, end, error.message.clone()]
        })
        .collect();
    fields.join("\0")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The text of each element in the page that `start` opens and `end`
    /// closes, without the tags inside it.
    fn texts(start: &str, end: &str) -> Vec<String> {
        include_str!("../../site/index.html")
            .split(start)
            .skip(1)
            .map(|rest| {
                let html = rest.split(end).next().expect("splitting gives something");
                let (_, html) = html.split_once('>').expect("the tag is closed");
                let (first, rest) = html.split_once('<').unwrap_or((html, ""));
                let after_tags = rest.split('<').filter_map(|part| part.split_once('>'));
                let text: String = [first]
                    .into_iter()
                    .chain(after_tags.map(|(_, text)| text))
                    .collect();
                text.replace("&lt;", "<")
                    .replace("&gt;", ">")
                    .replace("&amp;", "&")
            })
            .collect()
    }

    #[test]
    fn all_the_code_in_the_page_compiles() {
        let mut programs = texts("<textarea", "</textarea>");
        // The examples are parts of programs, which don't have a `main`.
        let examples = texts("<pre class=\"snippet", "</pre>");
        programs.extend(
            examples
                .iter()
                .map(|example| format!("{example}\n\nfn main() -> Int {{\n    return 0\n}}")),
        );
        assert!(programs.len() > 1, "the page should have code in it");
        for program in programs {
            if let Err(errors) = build(program.clone()) {
                panic!("{}\n\n{program}", errors.replace('\0', "\n"));
            }
        }
    }

    #[test]
    fn errors_are_indexed_like_javascript_strings() {
        // `é` is 2 bytes and `😀` is 4, but they're 1 and 2 UTF-16 code units.
        let errors = build("/* é😀 */ let x = )".to_string()).expect_err("it doesn't parse");
        let fields: Vec<_> = errors.split('\0').collect();
        assert_eq!(fields[..3], ["/main", "18", "19"]);
    }

    #[test]
    fn errors_about_the_whole_file_have_no_place() {
        let errors = build("let x = 1".to_string()).expect_err("it has no `main`");
        assert_eq!(errors, "/main\0\0\0expected `fn main() -> Int`");
    }
}
