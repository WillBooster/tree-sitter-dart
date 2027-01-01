# @willbooster/tree-sitter-dart

[![npm version](https://img.shields.io/npm/v/@willbooster/tree-sitter-dart.svg)](https://www.npmjs.com/package/@willbooster/tree-sitter-dart)
[![license](https://img.shields.io/npm/l/@willbooster/tree-sitter-dart.svg)](https://www.npmjs.com/package/@willbooster/tree-sitter-dart)
[![Test](https://github.com/WillBooster/tree-sitter-dart/actions/workflows/test.yml/badge.svg)](https://github.com/WillBooster/tree-sitter-dart/actions/workflows/test.yml)
[![Test rust](https://github.com/WillBooster/tree-sitter-dart/actions/workflows/test-rust.yml/badge.svg)](https://github.com/WillBooster/tree-sitter-dart/actions/workflows/test-rust.yml)
[![semantic-release](https://img.shields.io/badge/%20%20%F0%9F%93%A6%F0%9F%9A%80-semantic--release-e10079.svg)](https://github.com/semantic-release/semantic-release)
[![wbfy](https://img.shields.io/badge/wbfy-22.16.1-1e90ff.svg)](https://github.com/WillBooster/shared/tree/main/packages/wbfy)
[![crates.io](https://img.shields.io/crates/v/willbooster-tree-sitter-dart.svg)](https://crates.io/crates/willbooster-tree-sitter-dart)

Dart grammar for [tree-sitter](https://github.com/tree-sitter/tree-sitter), forked from
[nielsenko/tree-sitter-dart](https://github.com/nielsenko/tree-sitter-dart). We are grateful
to its authors and contributors. This is not an official release of that project.

This fork extends upstream's version 0.2.0 grammar, uses an external scanner, and generates the parser with the
[WillBooster/tree-sitter](https://github.com/WillBooster/tree-sitter) generator. The parser uses ABI `0x57420019`,
which requires a WillBooster runtime at version 63.0.0 or later. This package is tested with 63.0.0.

## Differences from upstream's parser

Known differences from upstream's 0.2.0 parser include:

- If-case statements and collection elements expose an `if_case_clause` containing `case`, the complete pattern, and its optional guard. Consequence and alternative fields remain on the containing if node.

- Arrow function bodies include trailing selectors. For `(x) => a.b(x)`, the call belongs inside the
  `function_expression_body`; upstream attaches it to the arrow function instead. Nested arrow functions follow the
  same rule. Block-bodied function literals still support immediate calls and member access. Public node names and
  the `parameters:` and `body:` fields are preserved.
- The names in a declaration of top-level variables or fields are `initialized_identifier` nodes in an
  `initialized_identifier_list`, with or without an initializer. A `this(...)` redirection is an entry of `initializers` like `super(...)`.
- `const A.b()` and `new A.b()` have a `name` field with a `qualified` node instead of `type` and `constructor`, since the
  syntax does not tell a library prefix from a class.
- `async*` and `sync*` are two tokens, a keyword and `*`.
- All binary operators except `as` and `is` form a `binary_expression`; `compound_assignment_operator`,
  `equality_operator`, `if_null_operator`, `and_operator`, `or_operator`, `shift_operator`, `increment_operator`,
  `cascade_operator`, and `spread_operator` are named nodes.
- A `string_literal` holds `string_start`, `string_content`, and `string_end` nodes for every kind of quotes.
- `C.new` is a `member_expression`, and `C<int>.new()` is a `call_expression`. The left side of an assignment is a
  plain expression node without an `assignable_expression` around it.
- A bare name in a pattern is an `identifier`, whether it declares a variable or refers to a constant.
- Top-level functions, getters, and setters are `function_declaration` nodes, and variables are
  `top_level_variable_declaration` nodes, with or without `external`. They have no `modifier` or `type` field:
  `external` and the type of the variables are child nodes, and `final`, `const`, and `late` are anonymous tokens.
- `library_import` and `library_export` nodes are children of `source_file`, and an import holds its `uri`, `alias`, and
  `combinator` nodes without an `import_specification` around them.
- Annotations hold their arguments in an `arguments` node. The fields of a record literal are its direct children: a
  `named_argument` for a named field, and the expression itself for a positional one. The body of an extension is a
  `class_body`.
- Error recovery on invalid input can differ from upstream. For example, a block comment without `*/` extends to the end
  of the input.
- A NUL character in a line comment or between tokens parses as ordinary text, where upstream's lexer reports an error.

## Support Scope

This fork maintains only full parsing of open-source code, optimized for binary size and parse speed. The goal is a
correct tree, in linear time, for the open-source files that `script/parse-examples` pins. Syntax that none of those
files contains is out of scope and may yield `ERROR` or `MISSING` nodes or an incorrect tree; to get it supported, open
an issue that cites open-source code using it (repository, commit, path, and line). Any input parses without crashing or
failing to terminate. Invalid input may parse without `ERROR` or `MISSING` nodes. Incremental parsing is not supported,
and no queries (highlights, locals, injections, tags) are shipped. Node types, field names, and the trees that error
recovery produces may change; such changes are released as new major versions.

## Usage

The npm package ships `tree-sitter-dart.wasm` for
[@willbooster/web-tree-sitter](https://www.npmjs.com/package/@willbooster/web-tree-sitter) version 63.0.0 or later, which runs in Node.js, Bun, browsers, and Cloudflare Workers.
Install the grammar and its runtime together:

```sh
npm install @willbooster/tree-sitter-dart @willbooster/web-tree-sitter@63.0.0
```

In Node.js and Bun, load the grammar from its path:

```js
import { fileURLToPath } from 'node:url';

import { Language, Parser } from '@willbooster/web-tree-sitter';

await Parser.init();
const parser = new Parser();
const wasmPath = fileURLToPath(import.meta.resolve('@willbooster/tree-sitter-dart/tree-sitter-dart.wasm'));
parser.setLanguage(await Language.load(wasmPath));
const tree = parser.parse('void main() {}\n');
```

In browsers, serve both `.wasm` files and load them by URL (the example uses Vite's `?url` imports):

```js
import grammarUrl from '@willbooster/tree-sitter-dart/tree-sitter-dart.wasm?url';
import { Language, Parser } from '@willbooster/web-tree-sitter';
import runtimeUrl from '@willbooster/web-tree-sitter/web-tree-sitter.wasm?url';

await Parser.init({ locateFile: () => runtimeUrl });
const parser = new Parser();
parser.setLanguage(await Language.load(grammarUrl));
```

Cloudflare Workers do not allow compiling Wasm at run time, so import both `.wasm` files as modules, with or without
Node.js compatibility:

```js
import grammar from '@willbooster/tree-sitter-dart/tree-sitter-dart.wasm';
import { Language, Parser } from '@willbooster/web-tree-sitter';
import runtime from '@willbooster/web-tree-sitter/web-tree-sitter.wasm';

await Parser.init({ wasmModule: runtime });
const parser = new Parser();
parser.setLanguage(await Language.load(grammar));
```

The package also ships `grammar.js` and the node types in `src/node-types.json`.

In Rust, depend on the [crate](https://crates.io/crates/willbooster-tree-sitter-dart) and on
[willbooster-tree-sitter](https://crates.io/crates/willbooster-tree-sitter), the runtime this package is tested and
fuzzed with:

```sh
cargo add willbooster-tree-sitter@63.0.0 --rename tree-sitter
cargo add willbooster-tree-sitter-dart --rename tree-sitter-dart
```

```rust
let mut parser = tree_sitter::Parser::new();
parser.set_language(&tree_sitter_dart::LANGUAGE.into())?;
```

## Development

```sh
mise install
bun install --frozen-lockfile
bun run test/ci-setup # installs Chromium for the browser test
bun run build/ci
bun run test
script/parse-examples
cargo test
```

The scripts and tests generate, build, test, and parse with `script/tree-sitter`, the tree-sitter CLI of the
WillBooster/tree-sitter runtime version locked in `Cargo.lock`, since the generator and the runtime of upstream's CLI are
not the ones this package ships with. Its first run downloads that CLI from the runtime's GitHub Release, or builds it
with `cargo` (whose build runs the CMake that `mise.toml` pins) when the download fails or the release has no binary that runs here. Run other CLI commands through it as
well (e.g. `script/tree-sitter parse --grammar-path . file.dart`).

After changing the grammar or `tree-sitter.json`, run `bun run generate` and commit `src/`. The Wasm build regenerates the parser sources before compilation.

`bun run test` runs:

- the corpus in `test/corpus`, with the native build and with the Wasm build (the first run downloads the WASI SDK);
- a check that the real-world Dart files in `examples/` fail to parse exactly as listed in
  `script/known-failures.txt`, which is empty now. The first run clones the repositories. The example repositories are pinned to commits in
  `script/parse-examples`. After a grammar change or a moved pin alters that list, `script/parse-examples` rewrites it;
  review its diff before committing;
- a performance check (`test/unit/performance.test.ts`) that recovering from an error on each line takes linear
  time, since consumers parse files while they are being edited. It loads the Wasm build through
  @willbooster/web-tree-sitter, which `bun run build/ci` rebuilds after regenerating the parser;
- a check (`test/unit/runtimeVersion.test.ts`) that `@willbooster/web-tree-sitter` in `package.json` and
  `willbooster-tree-sitter` in `Cargo.lock` are the same version, since the Wasm tests run on the former and the Rust
  tests, the fuzzer, and the CLI on the latter;
- tests that load the Wasm build with @willbooster/web-tree-sitter in Chromium (`test/e2e/browser.test.ts`) and in
  Cloudflare Workers with and without Node.js compatibility (`test/e2e/workers.test.ts`).

The tests and `script/parse-examples` compile the parser into `.tmp/tree-sitter-lib` rather than the CLI's cache shared
by every checkout.

CI also runs these tests on Linux arm64, where the CLI compiles the parser and the scanner with the platform's
C compiler as the crate does for its users, and fuzzes the parser with libFuzzer and sanitizers
(`.github/workflows/robustness.yml`).

### References

- [Dart language specification](https://dart.dev/guides/language/spec)
