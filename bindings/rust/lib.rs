//! This crate provides Dart language support for the [tree-sitter] parsing library.
//!
//! The parser uses ABI `0x57420017`, which requires [`willbooster-tree-sitter`] version 60.0.3
//! or later. This crate is tested with 61.0.5. Add it as
//! `tree-sitter = { package = "willbooster-tree-sitter", version = "61.0.5" }`.
//!
//! Typically, you will use the [`LANGUAGE`] constant to add this language to a
//! tree-sitter [`Parser`], and then use the parser to parse some code:
//!
//! ```
//! let code = "void main() {\n  print('Hello');\n}\n";
//! let mut parser = tree_sitter::Parser::new();
//! let language = tree_sitter_dart::LANGUAGE;
//! parser
//!     .set_language(&language.into())
//!     .expect("Error loading Dart parser");
//! let tree = parser.parse(code).unwrap();
//! assert!(!tree.root_node().has_error());
//! ```
//!
//! [`Parser`]: https://docs.rs/willbooster-tree-sitter/61.0.5/tree_sitter/struct.Parser.html
//! [tree-sitter]: https://tree-sitter.github.io/
//! [`willbooster-tree-sitter`]: https://crates.io/crates/willbooster-tree-sitter

use tree_sitter_language::LanguageFn;

unsafe extern "C" {
    fn tree_sitter_dart() -> *const ();
}

/// The tree-sitter [`LanguageFn`] for this grammar.
pub const LANGUAGE: LanguageFn = unsafe { LanguageFn::from_raw(tree_sitter_dart) };

/// The content of the [`node-types.json`] file for this grammar.
///
/// [`node-types.json`]: https://tree-sitter.github.io/tree-sitter/using-parsers/6-static-node-types
pub const NODE_TYPES: &str = include_str!("../../src/node-types.json");

#[cfg(test)]
mod tests {
    #[test]
    fn preserves_nul_in_comments_and_string_content() {
        for source in [
            "/* before\0after */ void following() {}",
            "/** before\0after */ void following() {}",
            "/* outer /* before\0after */ outer */ void following() {}",
            "var text = 'before\0after'; void following() {}",
            "var text = r'\\before\0after'; void following() {}",
            "var text = \"before\0after\"; void following() {}",
            "var text = \"\"\"before\0after\"\"\"; void following() {}",
        ] {
            let tree = parse(source);
            let root = tree.root_node();
            assert!(!root.has_error(), "{source:?}: {}", root.to_sexp());
            let following = root
                .named_child((root.named_child_count() - 1).try_into().unwrap())
                .unwrap();
            assert_eq!(following.kind(), "function_declaration");
            assert_eq!(
                following.utf8_text(source.as_bytes()).unwrap(),
                "void following() {}"
            );
        }
    }

    #[test]
    fn carriage_returns_continue_multiline_strings() {
        for raw in ["", "r"] {
            for quote in ["'''", "\"\"\""] {
                parse_valid(&format!("var text = {raw}{quote}before\rafter{quote};"));
            }
        }
    }

    #[test]
    fn decimal_digits_do_not_extend_an_escape() {
        for quote in ["'", "\"", "'''", "\"\"\""] {
            let source = format!("var s = {quote}\\012{quote};");
            let tree = parse_valid(&source);
            let start = source.find('\\').unwrap();
            let escape = tree
                .root_node()
                .descendant_for_byte_range(start, start + 2)
                .unwrap();
            assert_eq!(escape.kind(), "escape_sequence");
            assert_eq!(escape.utf8_text(source.as_bytes()).unwrap(), "\\0");
        }
    }

    #[test]
    fn multiline_strings_keep_escaped_line_terminators() {
        for quote in ["'''", "\"\"\""] {
            for body in ["a\\\nb", "a\\\rb"] {
                let source = format!("var s = {quote}{body}{quote};\nvoid following() {{}}");
                let tree = parse_valid(&source);
                let following = tree.root_node().named_child(1).unwrap();
                assert_eq!(
                    following.utf8_text(source.as_bytes()).unwrap(),
                    "void following() {}"
                );
            }
        }
    }

    #[test]
    fn shebang_ends_at_carriage_return_or_eof() {
        for ending in ["", "\n", "\r", "\r\n"] {
            let mut source = format!("#!/usr/bin/env dart{ending}");
            if !ending.is_empty() {
                source.push_str("void following() {}");
            }
            let tree = parse(&source);
            let root = tree.root_node();
            assert!(!root.has_error(), "{source:?}: {}", root.to_sexp());
            assert_eq!(
                root.named_child(0)
                    .unwrap()
                    .utf8_text(source.as_bytes())
                    .unwrap(),
                "#!/usr/bin/env dart"
            );
            if !ending.is_empty() {
                assert_eq!(root.named_child(1).unwrap().kind(), "function_declaration");
            }
        }
    }

    #[test]
    fn function_types_keep_their_return_types_and_parameter_lists() {
        for (prefix, function_type, suffix) in [
            ("typedef F = ", "Future<int> Function()", ";"),
            ("typedef F = ", "void Function(int)", ";"),
            ("typedef F = ", "(int, int) Function()", ";"),
            ("List<", "Future<int> Function()", "> values = [];"),
            ("bool f(Object x) => x is ", "Future<int> Function()", ";"),
            ("typedef F = ", "Future<void> Function()", "?;"),
        ] {
            let source = format!("{prefix}{function_type}{suffix}");
            let tree = parse_valid(&source);
            let node = tree
                .root_node()
                .named_descendant_for_byte_range(prefix.len(), prefix.len() + function_type.len())
                .unwrap();
            assert_eq!(
                node.kind(),
                "function_type",
                "{source}: {}",
                tree.root_node().to_sexp()
            );
            assert!(node.to_sexp().contains("(parameter_type_list"));
            assert!(!node.to_sexp().contains("(binary_expression"));
        }
    }

    #[test]
    fn lone_return_type_nodes_keep_their_named_children() {
        for (text, expected_kind) in [("void", "void_type"), ("(int, int)", "record_type")] {
            let prefix = "typedef F = ";
            let source = format!("{prefix}{text} Function();");
            let tree = parse_valid(&source);
            let node = tree
                .root_node()
                .named_descendant_for_byte_range(prefix.len(), prefix.len() + text.len())
                .unwrap();
            assert_eq!(node.kind(), expected_kind, "{}", tree.root_node().to_sexp());
            assert_eq!(node.parent().unwrap().kind(), "type");
        }
    }

    #[test]
    fn function_names_and_bare_function_types_remain_distinct() {
        for source in ["Function value;", "Function? value;"] {
            let tree = parse_valid(source);
            assert!(!tree.root_node().to_sexp().contains("(function_type"));
        }
        let tree = parse_valid("void f() { Function(); Function.named(); g<Function>(x); }");
        assert_eq!(
            tree.root_node()
                .to_sexp()
                .matches("(call_expression")
                .count(),
            3
        );
        assert!(!tree.root_node().to_sexp().contains("(function_type"));
    }

    #[test]
    fn declaration_modifiers_are_not_function_return_types() {
        for (keyword, source) in [
            ("static", "class C { static Function() callback = () {}; }"),
            (
                "covariant",
                "class C { covariant Function() field = () {}; }",
            ),
            ("late", "class C { late Function() later; }"),
            ("external", "class C { external Function() native; }"),
            ("external", "class C { external set value(v); }"),
            (
                "required",
                "class C { C({required this.number}); final int number; }",
            ),
        ] {
            let tree = parse_valid(source);
            let start = source.find(keyword).unwrap();
            let node = tree
                .root_node()
                .named_descendant_for_byte_range(start, start + keyword.len())
                .unwrap();
            assert_ne!(
                node.kind(),
                "type_identifier",
                "{source}: {}",
                tree.root_node().to_sexp()
            );
            assert_ne!(
                node.kind(),
                "identifier",
                "{source}: {}",
                tree.root_node().to_sexp()
            );
        }
    }

    #[test]
    fn built_in_words_remain_identifiers_outside_modifier_positions() {
        for name in ["static", "covariant", "late", "external", "required"] {
            for source in [
                format!("var {name} = 1;"),
                format!("void f(dynamic value) {{ value.{name}(); }}"),
            ] {
                let tree = parse_valid(&source);
                let start = source.find(name).unwrap();
                let node = tree
                    .root_node()
                    .named_descendant_for_byte_range(start, start + name.len())
                    .unwrap();
                assert_eq!(
                    node.kind(),
                    "identifier",
                    "{source}: {}",
                    tree.root_node().to_sexp()
                );
            }
        }
    }

    #[test]
    fn reserved_words_cannot_name_variables_parameters_or_types() {
        for source in [
            "var class = 1;",
            "void f(int throw) {}",
            "List<false> values = [];",
        ] {
            let tree = parse(source);
            assert!(
                tree.root_node().has_error(),
                "{source}: {}",
                tree.root_node().to_sexp()
            );
        }
    }

    #[test]
    fn keyword_prefixes_remain_valid_identifiers() {
        parse_valid(
            "class Classic {} var classified = 1; void f(int returnValue) { if (returnValue > 0) { return; } }",
        );
    }

    #[test]
    fn this_remains_valid_in_simple_string_interpolation() {
        let source = "class C { String text() => '$this'; }";
        let tree = parse_valid(source);
        let start = source.find("this").unwrap();
        let node = tree
            .root_node()
            .named_descendant_for_byte_range(start, start + 4)
            .unwrap();
        assert_eq!(node.kind(), "identifier_dollar_escaped");
    }

    #[test]
    fn void_symbol_keeps_its_identifier_leaf() {
        let source = "var symbol = #void;";
        let tree = parse_valid(source);
        let start = source.find("void").unwrap();
        let node = tree
            .root_node()
            .named_descendant_for_byte_range(start, start + 4)
            .unwrap();
        assert_eq!(node.kind(), "identifier");
        assert_eq!(node.named_child_count(), 0);
        assert_eq!(node.parent().unwrap().kind(), "symbol_literal");
        assert!(parse("var symbol = #prefix.void;").root_node().has_error());
    }

    #[test]
    fn new_constructor_names_keep_explicit_fields() {
        for (keyword, expected_kind) in [
            ("new", "new_expression"),
            ("const", "const_object_expression"),
        ] {
            for type_name in ["C", "C<int>", "prefix.C", "prefix.C<int>"] {
                let source = format!("var value = {keyword} {type_name}.new();");
                let tree = parse_valid(&source);
                let expression =
                    assert_new_constructor(&tree, &source, expected_kind, "constructor");
                assert_eq!(
                    expression
                        .child_by_field_name("type")
                        .unwrap()
                        .utf8_text(source.as_bytes())
                        .unwrap(),
                    type_name
                );
            }
        }
    }

    #[test]
    fn generic_new_calls_are_not_relational_comparisons() {
        let prefix = "var value = ";
        for type_name in ["C", "prefix.C"] {
            let call = format!("{type_name}<int>.new()");
            let source = format!("{prefix}{call};");
            let tree = parse_valid(&source);
            let expression = tree
                .root_node()
                .named_descendant_for_byte_range(prefix.len(), prefix.len() + call.len())
                .unwrap();
            assert_eq!(
                expression.kind(),
                "call_expression",
                "{}",
                tree.root_node().to_sexp()
            );
        }
    }

    #[test]
    fn redirecting_factories_accept_new_constructor_targets() {
        for modifier in ["", "const "] {
            for target in ["Bar", "Bar<T>", "prefix.Bar", "prefix.Bar<T>"] {
                let source = format!("class Foo<T> {{ {modifier}factory Foo() = {target}.new; }}");
                let tree = parse_valid(&source);
                assert_new_constructor(
                    &tree,
                    &source,
                    "redirecting_factory_constructor_signature",
                    "target_constructor",
                );
            }
        }
    }

    #[test]
    fn spaces_inside_an_annotated_record_return_keep_the_record_type() {
        let before = "@v/*x*/(int,int) f()=>(1,2);";
        for offset in [8, 11, 12, 15, 16, 19, 20, 22, 23, 24, 25, 26, 27] {
            let after = format!("{} {}", &before[..offset], &before[offset..]);
            let tree = parse_valid(&after);
            let signature = tree
                .root_node()
                .named_child(0)
                .unwrap()
                .child_by_field_name("signature")
                .unwrap();
            let return_type = signature.child_by_field_name("return_type").unwrap();
            assert_eq!(
                return_type.named_child(0).unwrap().kind(),
                "record_type",
                "{after}"
            );
        }
    }

    fn assert_new_constructor<'tree>(
        tree: &'tree tree_sitter::Tree,
        source: &str,
        expected_kind: &str,
        name_field: &str,
    ) -> tree_sitter::Node<'tree> {
        let start = source.rfind("new").unwrap();
        let name = tree
            .root_node()
            .named_descendant_for_byte_range(start, start + 3)
            .unwrap();
        assert_eq!(name.kind(), "identifier");
        let constructor = name.parent().unwrap();
        assert_eq!(constructor.kind(), expected_kind);
        assert_eq!(constructor.child_by_field_name(name_field), Some(name));
        constructor
    }

    fn parse_valid(source: &str) -> tree_sitter::Tree {
        let tree = parse(source);
        assert!(
            !tree.root_node().has_error(),
            "{source:?}: {}",
            tree.root_node().to_sexp()
        );
        tree
    }

    fn parse(source: &str) -> tree_sitter::Tree {
        let mut parser = tree_sitter::Parser::new();
        parser.set_language(&super::LANGUAGE.into()).unwrap();
        parser.parse(source).unwrap()
    }
}
