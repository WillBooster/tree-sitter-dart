/**
 * @file Dart grammar for tree-sitter
 * @author Kasper Overgård Nielsen <kasper@byolimit.com>
 * @license MIT
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

// Operator precedence levels (from Dart spec, ascending)
const PREC = {
  CASCADE: 2,
  ASSIGNMENT: 3,
  CONDITIONAL: 4,
  IF_NULL: 5,
  LOGICAL_OR: 6,
  LOGICAL_AND: 7,
  EQUALITY: 8,
  RELATIONAL: 9,
  BITWISE_OR: 10,
  BITWISE_XOR: 11,
  BITWISE_AND: 12,
  SHIFT: 13,
  ADDITIVE: 14,
  MULTIPLICATIVE: 15,
  UNARY_PREFIX: 16,
  UNARY_POSTFIX: 17,
  SELECTOR: 18,
  TYPE_IDENTIFIER: 19,
};

function commaSep1(rule) {
  return seq(rule, repeat(seq(",", rule)));
}

function commaSep(rule) {
  return optional(commaSep1(rule));
}

function commaSep1TrailingComma(rule) {
  return seq(rule, repeat(seq(",", rule)), optional(","));
}

function commaSepTrailingComma(rule) {
  return seq(repeat(seq(rule, ",")), optional(rule));
}

// Wraps a type expression with the optional `?` nullable marker.
function nullable(rule) {
  return seq(rule, optional("?"));
}

// Produces the 5 wrapper rules shared between non-cascade and cascade postfix
// chains: member/index/null-aware-member/null-aware-index/null-assertion.
// `base` is the recursive postfix-chain rule name (the "object" position).
// `prefix` is "" for non-cascade and "cascade_" for cascade variants.
function postfixChainWrappers(base, prefix) {
  return {
    [`${prefix}member_expression`]: ($) =>
      prec.left(PREC.UNARY_POSTFIX, seq(
        field("object", $[base]), ".", field("property", $._identifier_or_new),
      )),
    [`${prefix}index_expression`]: ($) =>
      prec.left(PREC.UNARY_POSTFIX, seq(
        field("object", $[base]), "[", field("index", $._expression), "]",
      )),
    [`${prefix}null_aware_member_expression`]: ($) =>
      prec.left(PREC.UNARY_POSTFIX, seq(
        field("object", $[base]), $._null_aware_dot, field("property", $.identifier),
      )),
    // A precedence above that of `_unary_expression` would read `a ? [b] : c` as the start of `a?[b]`.
    [`${prefix}null_aware_index_expression`]: ($) =>
      prec(PREC.UNARY_PREFIX, seq(
        field("object", $[base]), "?", "[", field("index", $._expression), "]",
      )),
    [`${prefix}null_assertion_expression`]: ($) =>
      prec.left(PREC.UNARY_POSTFIX, seq(
        field("value", $[base]), "!",
      )),
  };
}

// The scanner reads these operators so that states accepting only a prefix of one, such as `?` without `??`, can merge
// with states accepting both: Dart always reads the longest operator, so its text never means the prefix.
function operatorTokens($) {
  return [
    $.compound_assignment_operator,
    $.equality_operator,
    $.increment_operator,
    $.cascade_operator,
    $.spread_operator,
    $._null_aware_dot,
    $.if_null_operator,
    $.and_operator,
    $.or_operator,
    $._less_or_equal,
    $._left_shift,
    $._integer_division,
  ];
}

module.exports = grammar({
  name: "dart",

  externals: ($) => [
    $.string_start,
    $.string_content,
    $.string_end,
    $.comment,
    $._interpolation_start,
    $._instantiation_close,
    ...operatorTokens($),
    $.__error_recovery,
  ],

  // Two states also merge if only one of them accepts such a token, unless the other accepts a token in `unless`.
  mergeableExternals: ($) => [
    { token: $.comment, unless: [$.string_content] },
    { token: $.string_start, unless: [$.string_content] },
    ...operatorTokens($),
    { token: $._instantiation_close, unless: [">", ">=", ">>", ">>>", ">>=", ">>>="] },
  ],

  extras: ($) => [/\s/, $.comment],

  word: ($) => $._name,

  reserved: {
    global: ($) => [
      "assert", "break", "case", "catch", "class", "const", "continue",
      "default", "do", "else", "enum", "extends", "false", "final",
      "finally", "for", "if", "in", "is", "new", "null", "rethrow",
      "return", "super", "switch", "this", "throw", "true", "try",
      "var", "void", "while", "with",
    ],
  },

  supertypes: ($) => [$._statement, $._literal, $._declaration, $._instantiation],

  precedences: ($) => [
    ["call", "instantiation"],
  ],

  conflicts: ($) => [
    [$._type_name, $._qualified_constructor],
    [$.function_type, $.record_type_field, $._var_or_type],
    [$.record_type_field, $._var_or_type],
    [$.function_type, $.typed_identifier, $._var_or_type],
    [$.typed_identifier, $._var_or_type],
    [$.function_type, $._var_or_type, $._final_var_or_type],
    [$.function_type, $.record_type_field, $._var_or_type, $._final_var_or_type],
    [$.record_type_field, $._var_or_type, $._final_var_or_type],
    [$._var_or_type, $.operator_signature],
    [$._final_const_var_or_type, $.declaration],
    [$._final_const_var_or_type, $.constant_constructor_signature, $.redirecting_factory_constructor_signature],
    [$._final_const_var_or_type, $.constant_constructor_signature],
    [$._for_loop_parts, $._var_or_type, $.pattern_variable_declaration],
    [$._for_loop_parts, $._final_const_var_or_type, $.pattern_variable_declaration],
    [$._set_or_map_elements, $.map_pattern],
    [$._set_or_map_elements, $.block],
    [$._list_elements, $.list_pattern],
    [$._extension_definition, $._built_in_identifier],
    [$.function_type, $.record_type_field, $._final_var_or_type],
    [$.type],
    [$.function_type, $._final_const_var_or_type, $._final_var_or_type],
    [$.function_type, $._final_const_var_or_type],
    [$.type, $.function_type, $._built_in_identifier],
    [$.function_type, $._final_var_or_type],
    [$.function_type, $._var_or_type],
    [$.function_type, $.function_signature, $._var_or_type],
    [$.function_type, $._built_in_identifier],
    [$.type, $._built_in_identifier],
    [$._type_name, $._primary],
    [$._type_name, $._primary, $._function_name],
    [$._primary, $._simple_formal_parameter],
    [$.declaration, $._external_and_static],
    [$._var_or_type],
    [$._var_or_type, $.function_signature],
    [$._final_const_var_or_type],
    [$._final_const_var_or_type, $.const_object_expression],
    [$._expression],
    [$._primary, $._assignable_expression],
    [$._primary, $.labeled_statement],
    [$._type_name],
    [$._var_or_type, $._final_var_or_type],
    [$._final_const_var_or_type, $._final_var_or_type],
    [$.record_type_field, $._final_var_or_type],
    [$._final_var_or_type],
    [$.type_parameter, $._type_name],
    [$.pattern_variable_declaration, $._var_or_type],
    [$._final_const_var_or_type, $.pattern_variable_declaration],
    [$.static_member_shorthand, $.constant_pattern],
    [$._instantiation, $.constant_pattern],
    [$._literal, $.constant_pattern],
    [$.prefix_operator, $.constant_pattern],
    [$._parenthesized_pattern, $._pattern_field],
    [$.set_or_map_literal, $.constant_pattern],
    [$.list_literal, $.constant_pattern],
    [$.record_literal, $.constant_pattern],
    [$.declaration, $.external],
    [$.type_arguments, $.relational_operator],
    [$.type_arguments, $.relational_operator, $.type_parameters],
    [$._unary_expression, $.instantiation_expression],
    [$.record_type, $._record_literal_no_const],
    [$.record_type, $._record_literal_no_const, $.record_pattern],
    [$._record_literal_no_const, $.record_pattern],
    [$.record_type, $.record_pattern],
    [$._record_literal_no_const, $.formal_parameter_list],
    [$.switch_block, $.switch_expression],
    [$._primary, $.constructor_param],
    [$.switch_statement_case],
    [$._type_name, $._function_formal_parameter],
    [$._type_name, $._simple_formal_parameter],
    [$.type_alias, $._built_in_identifier],
    [$.function_signature, $.getter_signature, $._var_or_type],
    [$.function_signature, $.setter_signature, $._var_or_type],
    [$._final_const_var_or_type, $._built_in_identifier],
    [$._declared_identifier, $._built_in_identifier],
    [$.external, $._built_in_identifier],
    [$.declaration, $._built_in_identifier],
    [$.method_signature, $.declaration, $._built_in_identifier],
    [$.operator_signature, $._built_in_identifier],
    [$.function_signature, $._var_or_type, $.operator_signature],
    [$._function_formal_parameter, $._declared_identifier, $._built_in_identifier],
    [$.try_statement],
    [$._default_named_parameter, $._built_in_identifier],
    [$.library_name, $._built_in_identifier],
    [$.getter_signature, $._built_in_identifier],
    [$.setter_signature, $._built_in_identifier],
    [$.mixin_declaration, $._built_in_identifier],
    [$._type_name, $._function_name],
    [$.extension_type_declaration, $._built_in_identifier],
    [$._function_formal_parameter, $._simple_formal_parameter, $._declared_identifier, $._built_in_identifier],
    [$._named_parameter_type, $._built_in_identifier],
    [$.declaration, $.external, $._built_in_identifier],
    [$.declaration, $._external_and_static, $._built_in_identifier],
    [$.factory_constructor_signature, $.redirecting_factory_constructor_signature, $._built_in_identifier],
    [$.redirecting_factory_constructor_signature, $._built_in_identifier],
    [$._function_name, $.constructor_signature],
    [$._type_name, $._primary, $._function_formal_parameter],
    [$.factory_constructor_signature, $._built_in_identifier],
    [$._assignable_expression, $._simple_formal_parameter],
    [$._primary, $.super_formal_parameter],
    [$._final_const_var_or_type, $.class_declaration, $.mixin_declaration],
    [$.class_declaration, $.mixin_declaration, $._built_in_identifier],
    [$._unary_expression, $.null_aware_index_expression],
    [$._assignable_expression, $._postfix_expression],
    [$._type_name, $._primary, $._primary_pattern],
    [$._type_name, $._primary, $._simple_formal_parameter, $._primary_pattern],
    [$._primary, $._primary_pattern],
    [$._primary, $._simple_formal_parameter, $._primary_pattern],
    [$._type_name, $._primary_pattern],
  ],

  rules: {
    // ========================================================================
    // Top-level structure
    // ========================================================================

    source_file: ($) =>
      seq(
        optional($.script_tag),
        repeat(
          choice(
            $.library_name,
            $.library_import,
            $.library_export,
            $.part_directive,
            $.part_of_directive,
            $._top_level_definition,
          ),
        ),
      ),

    _top_level_definition: ($) => choice($._declaration, $.function_declaration, $.top_level_variable_declaration),

    // ========================================================================
    // Library structure (Phase 9)
    // ========================================================================

    script_tag: (_) => seq("#!", /[^\n\r]*/),

    library_name: ($) =>
      seq(
        optional($._metadata),
        "library",
        optional($.dotted_identifier_list),
        ";",
      ),

    library_import: ($) =>
      seq(
        optional($._metadata),
        "import",
        field("uri", $.configurable_uri),
        optional(seq(optional("deferred"), "as", field("alias", $.identifier))),
        repeat($.combinator),
        ";",
      ),

    library_export: ($) =>
      seq(
        optional($._metadata),
        "export",
        field("uri", $.configurable_uri),
        repeat($.combinator),
        ";",
      ),

    part_directive: ($) =>
      seq(optional($._metadata), "part", field("uri", $.uri), ";"),

    part_of_directive: ($) =>
      seq(
        optional($._metadata),
        "part",
        "of",
        choice($.dotted_identifier_list, $.uri),
        ";",
      ),

    uri: ($) => $.string_literal,

    configurable_uri: ($) => seq($.uri, repeat($.configuration_uri)),

    configuration_uri: ($) =>
      seq("if", "(", $.uri_test, ")", $.uri),

    uri_test: ($) =>
      seq($.dotted_identifier_list, optional(seq($.equality_operator, $.string_literal))),

    combinator: ($) => seq(choice("show", "hide"), commaSep1($.identifier)),

    dotted_identifier_list: ($) => seq($.identifier, repeat(seq(".", $.identifier))),

    // ========================================================================
    // Metadata / Annotations (Phase 9)
    // ========================================================================

    _metadata: ($) => repeat1($.annotation),

    annotation: ($) =>
      seq(
        "@",
        field("name", choice(alias($._annotation_name, $.identifier), alias($._annotation_qualified, $.qualified))),
        optional(choice(
          alias($._annotation_arguments, $.arguments),
          seq($.type_arguments, optional(seq(".", $._identifier_or_new)), $.arguments),
        )),
      ),

    // Dart reads parentheses after a space as the record type of the declaration.
    _annotation_arguments: ($) => seq(token.immediate("("), optional($._argument_list), ")"),

    _annotation_qualified: ($) =>
      seq(
        alias($._annotation_name, $.type_identifier),
        repeat1(seq(".", choice(alias($._annotation_name, $.identifier), "new"))),
      ),

    // A name of its own keeps the parentheses that must follow a name directly out of the states that read other names.
    _annotation_name: ($) => $._name,

    qualified: ($) =>
      choice(
        seq($._type_name, ".", $._identifier_or_new),
        seq($._type_name, ".", $._type_name, ".", $._identifier_or_new),
      ),

    // ========================================================================
    // Types (Phase 2)
    // ========================================================================

    type: ($) =>
      choice(
        nullable($.function_type),
        nullable($.record_type),
        $.void_type,
        nullable(seq($._type_name, optional($.type_arguments))),
        nullable("Function"),
      ),

    _type_name: ($) =>
      seq(
        alias($.identifier, $.type_identifier),
        optional(
          prec.right(PREC.TYPE_IDENTIFIER, seq(".", alias($.identifier, $.type_identifier))),
        ),
      ),

    void_type: (_) => "void",

    function_type: ($) =>
      prec.dynamic(3, seq(
        optional($.type),
        "Function",
        optional($.type_parameters),
        $.parameter_type_list,
      )),

    parameter_type_list: ($) =>
      seq(
        "(",
        repeat(seq($.normal_parameter_type, ",")),
        optional(choice($.normal_parameter_type, $.optional_parameter_types)),
        ")",
      ),

    normal_parameter_type: ($) =>
      seq(optional($._metadata), choice($.typed_identifier, $.type)),

    optional_parameter_types: ($) =>
      choice(
        $.optional_positional_parameter_types,
        $.named_parameter_types,
      ),

    optional_positional_parameter_types: ($) =>
      seq("[", commaSep1TrailingComma($.normal_parameter_type), "]"),

    named_parameter_types: ($) =>
      seq("{", commaSep1TrailingComma($._named_parameter_type), "}"),

    _named_parameter_type: ($) =>
      seq(optional($._metadata), optional("required"), $.typed_identifier),

    typed_identifier: ($) => seq(field("type", $.type), field("name", $.identifier)),

    type_arguments: ($) =>
      seq("<", commaSep1($.type), ">"),

    type_parameters: ($) =>
      seq("<", commaSep1($.type_parameter), ">"),

    type_parameter: ($) =>
      seq(
        optional($._metadata),
        field("name", alias($.identifier, $.type_identifier)),
        optional(seq("extends", field("bound", $.type))),
      ),

    record_type: ($) =>
      seq(
        "(",
        repeat(seq($.record_type_field, ",")),
        optional(choice(
          $.record_type_field,
          seq("{", commaSep1TrailingComma($.record_type_named_field), "}"),
        )),
        ")",
      ),

    record_type_field: ($) =>
      seq(optional($._metadata), field("type", $.type), optional(field("name", $.identifier))),

    record_type_named_field: ($) =>
      seq(optional($._metadata), $.typed_identifier),

    // ========================================================================
    // Literals (Phase 3)
    // ========================================================================

    _literal: ($) =>
      choice(
        $.null_literal,
        $.true,
        $.false,
        $.decimal_integer_literal,
        $.hex_integer_literal,
        $.decimal_floating_point_literal,
        $.string_literal,
        $.symbol_literal,
        $.list_literal,
        $.set_or_map_literal,
        $.record_literal,
      ),

    null_literal: (_) => "null",

    true: (_) => "true",
    false: (_) => "false",

    // Numeric literals (with digit separator support for Dart 3.6)
    decimal_integer_literal: (_) =>
      token(sep1(/[0-9]+/, /_+/)),

    hex_integer_literal: (_) =>
      token(seq(choice("0x", "0X"), sep1(/[A-Fa-f0-9]+/, /_+/))),

    decimal_floating_point_literal: (_) =>
      token(
        choice(
          seq(
            sep1(/[0-9]+/, /_+/),
            ".",
            sep1(/[0-9]+/, /_+/),
            optional(seq(/[eE]/, optional(choice("-", "+")), sep1(/[0-9]+/, /_+/))),
          ),
          seq(
            ".",
            sep1(/[0-9]+/, /_+/),
            optional(seq(/[eE]/, optional(choice("-", "+")), sep1(/[0-9]+/, /_+/))),
          ),
          seq(sep1(/[0-9]+/, /_+/), /[eE]/, optional(choice("-", "+")), sep1(/[0-9]+/, /_+/)),
        ),
      ),

    // --- Strings ---

    // Adjacent strings form one literal.
    string_literal: ($) =>
      repeat1(
        seq(
          $.string_start,
          repeat(choice($.string_content, $.escape_sequence, $.template_substitution)),
          $.string_end,
        ),
      ),

    template_substitution: ($) =>
      seq(
        alias($._interpolation_start, "$"),
        choice(
          seq("{", $._expression, "}"),
          $.identifier_dollar_escaped,
        ),
      ),

    identifier_dollar_escaped: (_) => /[a-zA-Z_]\w*/,

    escape_sequence: (_) => escapeSequence(/[^xu]/),

    // --- Symbol literals ---

    symbol_literal: ($) =>
      prec.right(
        seq(
          "#",
          choice(
            seq($.identifier, repeat(seq(".", $.identifier))),
            alias($.void_type, $.identifier),
            "~",
            $.binary_operator,
            "[]",
            "[]=",
          ),
        ),
      ),

    // --- Collection literals ---

    list_literal: ($) =>
      seq(
        optional("const"),
        optional($.type_arguments),
        $._list_elements,
      ),

    _list_elements: ($) => seq("[", commaSepTrailingComma($._element), "]"),

    set_or_map_literal: ($) =>
      seq(
        optional("const"),
        optional($.type_arguments),
        $._set_or_map_elements,
      ),

    _set_or_map_elements: ($) => seq("{", commaSepTrailingComma($._element), "}"),

    _element: ($) =>
      choice(
        $._expression,
        $.pair,
        $.spread_element,
        $.null_aware_element,
        $.null_aware_pair,
        $.if_element,
        $.for_element,
      ),

    null_aware_element: ($) => seq("?", $._expression),

    null_aware_pair: ($) =>
      choice(
        seq("?", field("key", $._expression), ":", optional("?"), field("value", $._expression)),
        seq(field("key", $._expression), ":", "?", field("value", $._expression)),
      ),

    pair: ($) =>
      seq(field("key", $._expression), ":", field("value", $._expression)),

    spread_element: ($) => seq($.spread_operator, field("value", $._expression)),

    if_element: ($) =>
      prec.right(seq(
        "if",
        $._if_condition,
        field("consequence", $._element),
        optional(seq("else", field("alternative", $._element))),
      )),

    _if_condition: ($) => seq("(", field("condition", $._expression), optional($.if_case_clause), ")"),

    for_element: ($) =>
      seq(
        optional("await"),
        "for",
        "(", $._for_loop_parts, ")",
        field("body", $._element),
      ),

    // --- Record literals ---

    record_literal: ($) =>
      seq(optional("const"), $._record_literal_no_const),

    _record_literal_no_const: ($) =>
      seq(
        "(",
        optional(
          choice(
            $.named_argument,
            seq(choice($.named_argument, $._expression), ",", optional($._argument_list)),
          ),
        ),
        ")",
      ),

    // ========================================================================
    // Expressions (Phase 4)
    // ========================================================================

    _expression: ($) =>
      choice(
        $.pattern_assignment,
        $.assignment_expression,
        $.throw_expression,
        seq($._real_expression, repeat($.cascade_section)),
      ),

    _expression_without_cascade: ($) =>
      choice(
        alias($._assignment_expression_without_cascade, $.assignment_expression),
        $._real_expression,
        alias($._throw_expression_without_cascade, $.throw_expression),
      ),

    _assignment_expression_without_cascade: ($) =>
      assignmentExpression($, $._expression_without_cascade),

    _throw_expression_without_cascade: ($) =>
      seq("throw", field("value", $._expression_without_cascade)),

    _real_expression: ($) =>
      choice(
        $.conditional_expression,
        $.binary_expression,
        $.type_cast_expression,
        $.type_test_expression,
        $._unary_expression,
      ),

    // --- Throw ---

    throw_expression: ($) => seq("throw", field("value", $._expression)),

    // --- Assignment ---

    assignment_expression: ($) =>
      assignmentExpression($, $._expression),

    _assignment_operator: ($) => choice("=", ">>=", ">>>=", $.compound_assignment_operator),

    _assignable_expression: ($) =>
      choice(
        $.identifier,
        $.member_expression,
        $.index_expression,
        $.null_aware_member_expression,
        $.null_aware_index_expression,
      ),

    // --- Conditional ---

    conditional_expression: ($) =>
      prec.left(
        PREC.CONDITIONAL,
        seq(
          $._real_expression,
          "?",
          // Dart allows no cascade here, but accepting one lets these parse states merge with those of other expressions.
          field("consequence", $._expression),
          ":",
          field("alternative", $._expression_without_cascade),
        ),
      ),

    // --- Binary ---

    binary_expression: ($) =>
      choice(
        ...[
          [PREC.IF_NULL, $.if_null_operator],
          [PREC.LOGICAL_OR, $.or_operator],
          [PREC.LOGICAL_AND, $.and_operator],
          [PREC.EQUALITY, $.equality_operator],
          [PREC.RELATIONAL, $.relational_operator],
          [PREC.BITWISE_OR, "|"],
          [PREC.BITWISE_XOR, "^"],
          [PREC.BITWISE_AND, "&"],
          [PREC.SHIFT, $.shift_operator],
          [PREC.ADDITIVE, $._additive_operator],
          [PREC.MULTIPLICATIVE, $._multiplicative_operator],
        ].map(([precedence, operator]) => prec.left(precedence, seq($._real_expression, operator, $._real_expression))),
      ),

    relational_operator: ($) => choice("<", ">", $._less_or_equal, ">="),

    // --- Type test/cast ---

    type_test_expression: ($) =>
      prec(PREC.RELATIONAL, seq($._real_expression, $.type_test)),

    type_test: ($) => seq($.is_operator, $.type),

    is_operator: (_) => seq("is", optional("!")),

    type_cast_expression: ($) =>
      prec.left(PREC.RELATIONAL, seq($._real_expression, $.type_cast)),

    type_cast: ($) => seq("as", $.type),

    shift_operator: ($) => choice($._left_shift, ">>>", ">>"),

    _additive_operator: (_) => choice("+", "-"),

    _multiplicative_operator: ($) => choice("*", "/", "%", alias($._integer_division, "~/")),

    // --- Unary ---

    _unary_expression: ($) =>
      prec(
        PREC.UNARY_PREFIX,
        choice($._postfix_expression, $.unary_expression, $.function_expression),
      ),

    unary_expression: ($) =>
      prec(
        PREC.UNARY_PREFIX,
        choice(
          seq($.prefix_operator, $._unary_expression),
          seq($.negate_operator, $._unary_expression),
          $.await_expression,
          seq($.increment_operator, $._assignable_expression),
        ),
      ),

    prefix_operator: (_) => choice("-", "~"),

    negate_operator: (_) => "!",

    await_expression: ($) => seq("await", $._unary_expression),

    // --- Postfix ---

    _postfix_expression: ($) =>
      choice(
        $._primary,
        $.call_expression,
        $.member_expression,
        $.index_expression,
        $.null_aware_member_expression,
        $.null_aware_index_expression,
        $.null_assertion_expression,
        $.instantiation_expression,
        $.postfix_expression,
      ),

    postfix_expression: ($) =>
      prec.right(
        seq(field("argument", $._assignable_expression), $.increment_operator),
      ),

    call_expression: ($) =>
      prec.dynamic(1, prec("call",
        seq(
          field("function", $._postfix_expression),
          field("arguments", $.arguments),
        ),
      )),

    // Named prec required so the `<` ambiguity (call/instantiation/relational)
    // falls through to GLR conflict declarations rather than being auto-resolved.
    instantiation_expression: ($) =>
      prec("instantiation",
        seq(
          field("function", $._postfix_expression),
          field("type_arguments", alias($._instantiation_type_arguments, $.type_arguments)),
        ),
      ),

    _instantiation_type_arguments: ($) =>
      seq("<", commaSep1($.type), alias($._instantiation_close, ">")),

    ...postfixChainWrappers("_postfix_expression", ""),

    // --- Cascade ---

    cascade_section: ($) =>
      prec.left(
        PREC.CASCADE,
        seq(
          $.cascade_operator,
          $._cascade_postfix_expression,
          optional(seq($._assignment_operator, $._expression_without_cascade)),
        ),
      ),

    _cascade_postfix_expression: ($) =>
      choice(
        $.cascade_selector,
        $.cascade_call_expression,
        $.cascade_member_expression,
        $.cascade_index_expression,
        $.cascade_null_aware_member_expression,
        $.cascade_null_aware_index_expression,
        $.cascade_null_assertion_expression,
      ),

    cascade_selector: ($) =>
      choice(
        seq(optional("?"), "[", $._expression, "]"),
        $.identifier,
      ),

    // cascade_call_expression keeps `optional(type_arguments)` inline because
    // there's no `cascade_instantiation_expression` - bare `..foo<int>` (cascade
    // tearoff) isn't valid Dart, so the `<` fork that forced the call/instantiation
    // split on the non-cascade side doesn't apply here.
    //
    // The simple `..foo()` / `..foo<T>()` form exposes the method name as
    // `property:` directly (mirroring `member_expression` and
    // `cascade_member_expression`), so consumers don't need an extra hop
    // through `cascade_selector`. Chained forms (e.g. `..foo().bar()`) keep
    // the `function:` field for the more complex tail.
    cascade_call_expression: ($) =>
      prec.left(
        PREC.UNARY_POSTFIX,
        choice(
          prec.dynamic(1, seq(
            field("property", $.identifier),
            optional(field("type_arguments", $.type_arguments)),
            field("arguments", $.arguments),
          )),
          seq(
            field("function", $._cascade_postfix_expression),
            optional(field("type_arguments", $.type_arguments)),
            field("arguments", $.arguments),
          ),
        ),
      ),

    ...postfixChainWrappers("_cascade_postfix_expression", "cascade_"),

    // --- Primary expressions ---

    _primary: ($) =>
      choice(
        $._literal,
        $.identifier,
        alias($._function_primary, $.function_expression),
        $._instantiation,
        $.parenthesized_expression,
        "this",
        "super",
        $.switch_expression,
        $.static_member_shorthand,
      ),

    parenthesized_expression: ($) => seq("(", $._expression, ")"),

    function_expression: ($) =>
      seq(
        field("parameters", $._formal_parameter_part),
        field("body", $.function_expression_body),
      ),

    function_expression_body: ($) =>
      seq(optional("async"), "=>", $._expression),

    _function_primary: ($) =>
      seq(
        field("parameters", $._formal_parameter_part),
        field("body", alias($._function_primary_body, $.function_expression_body)),
      ),

    _function_primary_body: ($) =>
      seq(optional($._block_modifier), $.block),

    // Hidden supertype: any expression that constructs an instance. Lets
    // queries address the two forms (new/const) uniformly via
    // (_instantiation) without alternation. Does not add an AST layer.
    _instantiation: ($) =>
      choice($.new_expression, $.const_object_expression),

    new_expression: ($) => seq("new", $._constructor_call),

    _constructor_call: ($) =>
      choice(
        seq(field("type", $.type), field("arguments", $.arguments)),
        seq(
          field("type", $.type),
          ".",
          field("constructor", choice($.identifier, alias("new", $.identifier))),
          field("arguments", $.arguments),
        ),
        // `ui.Size()` names a type of a library and `Size.zero()` a constructor of a class, which only name resolution
        // can tell apart. Without the dynamic precedence, the parser picks this or the previous form arbitrarily.
        prec.dynamic(1, seq(field("name", alias($._qualified_constructor, $.qualified)), field("arguments", $.arguments))),
      ),

    _qualified_constructor: ($) =>
      seq(alias($.identifier, $.type_identifier), ".", prec(PREC.TYPE_IDENTIFIER + 1, $.identifier)),

    const_object_expression: ($) => seq("const", $._constructor_call),

    // Dot shorthand syntax (Dart 3.10+)
    static_member_shorthand: ($) =>
      prec.dynamic(-1,
        choice(
          seq(".", $.identifier),
          seq(".", "new"),
          constantShorthand($),
        ),
      ),

    // --- Arguments ---

    arguments: ($) => seq("(", optional($._argument_list), ")"),

    _argument_list: ($) =>
      prec.right(commaSep1TrailingComma(choice($.named_argument, $._expression))),

    named_argument: ($) => seq($.label, $._expression),

    // ========================================================================
    // Formal Parameters (Phase 5)
    // ========================================================================

    _formal_parameter_part: ($) =>
      seq(optional($.type_parameters), $.formal_parameter_list),

    formal_parameter_list: ($) =>
      seq(
        "(",
        repeat(seq($.formal_parameter, ",")),
        optional(choice($.formal_parameter, $.optional_formal_parameters)),
        ")",
      ),

    formal_parameter: ($) => seq(optional($._metadata), $._unannotated_formal_parameter),

    optional_formal_parameters: ($) =>
      choice(
        seq("[", commaSep1TrailingComma($._default_formal_parameter), "]"),
        seq("{", commaSep1TrailingComma($._default_named_parameter), "}"),
      ),

    _default_formal_parameter: ($) =>
      seq($.formal_parameter, optional(seq("=", $._expression))),

    _default_named_parameter: ($) =>
      seq(
        optional($._metadata),
        optional("required"),
        alias($._unannotated_formal_parameter, $.formal_parameter),
        optional(seq(choice("=", ":"), $._expression)),
      ),

    _unannotated_formal_parameter: ($) =>
      choice(
        $._function_formal_parameter,
        $._simple_formal_parameter,
        $.constructor_param,
        $.super_formal_parameter,
      ),

    _function_formal_parameter: ($) =>
      seq(
        optional("covariant"),
        optional($._final_const_var_or_type),
        $.identifier,
        $._formal_parameter_part,
        optional("?"),
      ),

    _simple_formal_parameter: ($) =>
      choice(
        $._declared_identifier,
        seq(optional("covariant"), field("name", $.identifier)),
      ),

    _declared_identifier: ($) =>
      seq(
        optional("covariant"),
        $._final_const_var_or_type,
        field("name", $.identifier),
      ),

    constructor_param: ($) =>
      seq(
        optional($._final_const_var_or_type),
        "this",
        ".",
        $.identifier,
        optional(seq($._formal_parameter_part, optional("?"))),
      ),

    super_formal_parameter: ($) =>
      seq(
        optional($._final_const_var_or_type),
        "super",
        ".",
        $.identifier,
        optional(seq($._formal_parameter_part, optional("?"))),
      ),

    // ========================================================================
    // Statements (Phase 6)
    // ========================================================================

    _statement: ($) =>
      choice(
        $.block,
        prec.dynamic(1, $.local_function_declaration),
        prec.dynamic(2, $.local_variable_declaration),
        $.for_statement,
        $.while_statement,
        $.do_statement,
        $.switch_statement,
        $.if_statement,
        $.try_statement,
        $.break_statement,
        $.continue_statement,
        $.rethrow_statement,
        $.return_statement,
        $.yield_statement,
        $.yield_each_statement,
        $.expression_statement,
        $.assert_statement,
        $.labeled_statement,
        $.empty_statement,
      ),

    empty_statement: (_) => ";",

    block: ($) => seq("{", repeat($._statement), "}"),

    expression_statement: ($) => seq($._expression, ";"),

    local_variable_declaration: ($) =>
      choice(
        seq(
          optional($._metadata),
          $.initialized_variable_definition,
          ";",
        ),
        seq(
          optional($._metadata),
          $.pattern_variable_declaration,
          ";",
        ),
      ),

    initialized_variable_definition: ($) =>
      seq(
        $._declared_identifier,
        optional(seq("=", field("value", $._expression))),
        repeat(seq(",", $.initialized_identifier)),
      ),

    local_function_declaration: ($) =>
      seq(
        optional($._metadata),
        $.function_signature,
        $.function_body,
      ),

    labeled_statement: ($) => seq($.identifier, ":", $._statement),

    // --- Control flow ---

    if_statement: ($) =>
      prec.right(seq(
        "if",
        $._if_condition,
        field("consequence", $._statement),
        optional(seq("else", field("alternative", $._statement))),
      )),

    if_case_clause: ($) => seq("case", $._guarded_pattern),

    for_statement: ($) =>
      seq(
        optional("await"),
        "for",
        "(", $._for_loop_parts, ")",
        field("body", $._statement),
      ),

    _for_loop_parts: ($) =>
      choice(
        seq(
          optional($._metadata),
          choice($._declared_identifier, $.identifier, seq(choice("final", "var"), $._outer_pattern)),
          "in",
          field("value", $._expression),
        ),
        seq(
          choice(
            field("init", $.local_variable_declaration),
            seq(commaSep(field("init", $._expression)), ";"),
          ),
          $._for_loop_tail,
        ),
      ),

    _for_loop_tail: ($) =>
      seq(field("condition", optional($._expression)), ";", commaSepTrailingComma(field("update", $._expression))),

    while_statement: ($) =>
      seq(
        "while",
        field("condition", $.parenthesized_expression),
        field("body", $._statement),
      ),

    do_statement: ($) =>
      seq(
        "do",
        field("body", $._statement),
        "while",
        field("condition", $.parenthesized_expression),
        ";",
      ),

    // --- Switch ---

    switch_statement: ($) =>
      seq(
        "switch",
        field("condition", $.parenthesized_expression),
        field("body", $.switch_block),
      ),

    switch_block: ($) =>
      seq(
        "{",
        repeat($.switch_statement_case),
        optional($.switch_statement_default),
        "}",
      ),

    switch_statement_case: ($) =>
      seq(
        repeat($.label),
        "case",
        $._guarded_pattern,
        ":",
        repeat($._statement),
      ),

    switch_statement_default: ($) =>
      seq(repeat($.label), "default", ":", repeat($._statement)),

    switch_expression: ($) =>
      seq(
        "switch",
        field("condition", $.parenthesized_expression),
        field("body", seq("{", commaSepTrailingComma($.switch_expression_case), "}")),
      ),

    switch_expression_case: ($) =>
      seq($._guarded_pattern, "=>", $._expression),

    // --- Exception handling ---

    try_statement: ($) =>
      seq(
        "try",
        field("body", $.block),
        optional(
          choice(
            $.finally_clause,
            seq(repeat1($._on_part), optional($.finally_clause)),
          ),
        ),
      ),

    _on_part: ($) =>
      choice(
        seq($.catch_clause, $.block),
        seq("on", $.type, optional($.catch_clause), $.block),
      ),

    catch_clause: ($) =>
      seq("catch", "(", field("exception", $.identifier), optional(seq(",", field("stack_trace", $.identifier))), ")"),

    finally_clause: ($) => seq("finally", $.block),

    // --- Jump statements ---

    break_statement: ($) => seq("break", optional($.identifier), ";"),

    continue_statement: ($) => seq("continue", optional($.identifier), ";"),

    rethrow_statement: (_) => seq("rethrow", ";"),

    return_statement: ($) => seq("return", optional($._expression), ";"),

    yield_statement: ($) => seq("yield", $._expression, ";"),

    yield_each_statement: ($) => seq("yield", "*", $._expression, ";"),

    // --- Assert ---

    assert_statement: ($) => seq($.assertion, ";"),

    assertion: ($) =>
      seq("assert", "(", $._expression, optional(seq(",", $._expression)), optional(","), ")"),

    // ========================================================================
    // Function signatures and bodies (Phase 7)
    // ========================================================================

    function_signature: ($) =>
      seq(
        optional(field("return_type", $.type)),
        field("name", $._function_name),
        field("parameters", $._formal_parameter_part),
      ),

    // All built-in identifiers can be used as function/method names
    _function_name: ($) => $.identifier,

    getter_signature: ($) =>
      seq(optional(field("return_type", $.type)), "get", field("name", $.identifier)),

    setter_signature: ($) =>
      seq(optional(field("return_type", $.type)), "set", field("name", $.identifier), field("parameters", $._formal_parameter_part)),

    function_body: ($) =>
      choice(
        seq(optional("async"), "=>", $._expression, ";"),
        seq(optional($._block_modifier), $.block),
        $.native,
      ),

    // `async*` as one token would keep the lexer from telling `async` apart from `as` by whole words, which prevents the
    // generator from merging many parse states.
    _block_modifier: (_) => choice("async", seq("async", "*"), seq("sync", "*")),

    native: ($) => seq("native", optional($.string_literal), ";"),

    // ========================================================================
    // Declarations and class members (Phase 7)
    // ========================================================================

    _declaration: ($) =>
      prec(
        1,
        choice(
          $.class_declaration,
          $.mixin_declaration,
          $.extension_declaration,
          $.extension_type_declaration,
          $.enum_declaration,
          $.type_alias,
        ),
      ),

    // --- Type helpers ---

    _final_const_var_or_type: ($) =>
      choice(
        seq(optional("late"), "final", optional($.type)),
        seq("const", optional($.type)),
        seq(optional("late"), $._var_or_type),
      ),

    _var_or_type: ($) =>
      choice($.type, seq("var", optional($.type))),

    _final_var_or_type: ($) => choice("var", "final", seq(optional("final"), $.type)),

    // --- Class members ---

    method_signature: ($) =>
      choice(
        seq($.constructor_signature, optional($.initializers)),
        $.factory_constructor_signature,
        seq(optional("static"), choice($.function_signature, $.getter_signature, $.setter_signature)),
        $.operator_signature,
        $.primary_constructor_body_signature,
      ),

    primary_constructor_body_signature: ($) =>
      seq("this", optional($.initializers)),

    declaration: ($) =>
      choice(
        $.primary_constructor_body_signature,
        seq(choice($.constructor_signature, $.constant_constructor_signature), optional($.initializers)),
        seq($.external, optional("const"), $.factory_constructor_signature),
        seq("external", $.constant_constructor_signature),
        $.redirecting_factory_constructor_signature,
        seq("external", $.constructor_signature),
        seq(optional($._external_and_static), $.getter_signature),
        seq(optional($._external_and_static), $.setter_signature),
        seq(optional($.external), $.operator_signature),
        seq(optional($._external_and_static), $.function_signature),
        seq("static", $.function_signature),
        seq(
          optional(choice(
            "static",
            seq("abstract", optional("covariant")),
            seq($.external, optional(choice("static", "covariant"))),
            "covariant",
          )),
          $._final_const_var_or_type,
          $.initialized_identifier_list,
        ),
      ),

    external: (_) => "external",

    _external_and_static: ($) => seq($.external, optional("static")),

    // --- Constructors ---

    constructor_signature: ($) =>
      seq(
        generativeConstructorHead($),
        field("parameters", $.formal_parameter_list),
      ),

    constant_constructor_signature: ($) =>
      seq(
        "const",
        generativeConstructorHead($),
        field("parameters", $.formal_parameter_list),
      ),

    factory_constructor_signature: ($) =>
      seq(factoryConstructorHead($), field("parameters", $.formal_parameter_list)),

    redirecting_factory_constructor_signature: ($) =>
      seq(optional("const"), factoryConstructorHead($), $._factory_redirection),

    _factory_redirection: ($) =>
      seq(
        field("parameters", $.formal_parameter_list),
        "=",
        field("target", $.type),
        optional(seq(".", field("target_constructor", choice($.identifier, alias("new", $.identifier))))),
      ),

    initializers: ($) => seq(":", commaSep1($.initializer_list_entry)),

    initializer_list_entry: ($) =>
      choice(
        seq(choice("super", "this"), optional(seq(".", choice($.identifier, "new"))), $.arguments),
        $.field_initializer,
        $.assertion,
      ),

    field_initializer: ($) =>
      seq(
        optional(seq("this", ".")),
        field("name", $.identifier),
        "=",
        field("value", $._expression),
      ),

    // --- Operators ---

    operator_signature: ($) =>
      seq(
        optional(field("return_type", $.type)),
        "operator",
        field("operator", choice("~", $.binary_operator, "[]", "[]=")),
        field("parameters", $.formal_parameter_list),
      ),

    binary_operator: ($) =>
      choice(
        $._multiplicative_operator,
        $._additive_operator,
        $.shift_operator,
        $.relational_operator,
        $.equality_operator,
        "|",
        "^",
        "&",
      ),

    // --- Field helpers ---

    initialized_identifier_list: ($) =>
      commaSep1($.initialized_identifier),

    initialized_identifier: ($) =>
      seq(field("name", $.identifier), optional(seq("=", field("value", $._expression)))),

    // ========================================================================
    // Top-level declarations (Phase 8)
    // ========================================================================

    // --- Classes ---

    class_declaration: ($) =>
      seq(
        optional($._metadata),
        optional($._class_modifiers),
        optional("mixin"),
        "class",
        choice($._class_definition, $.mixin_application_class),
      ),

    _class_definition: ($) =>
      seq(primaryConstructorHeader($, field("type_parameters", $.type_parameters)), $._class_tail),

    _class_tail: ($) => seq(optional(field("superclass", $.superclass)), $._interfaces_and_body),

    _interfaces_and_body: ($) =>
      seq(optional(field("interfaces", $.interfaces)), choice(field("body", $.class_body), ";")),

    _class_modifiers: ($) => repeat1(choice("sealed", "abstract", "base", "interface", "final")),

    primary_constructor: ($) =>
      seq(
        optional(seq(".", field("name", choice($.identifier, alias("new", $.identifier))))),
        field("parameters", $.formal_parameter_list),
      ),

    class_body: ($) =>
      seq(
        "{",
        repeat($.class_member),
        "}",
      ),

    class_member: ($) =>
      choice(
        seq(optional($._metadata), $.declaration, ";"),
        $.method_declaration,
      ),

    method_declaration: ($) =>
      seq(
        optional($._metadata),
        field("signature", $.method_signature),
        field("body", $.function_body),
      ),

    superclass: ($) =>
      choice(
        seq("extends", field("type", $.type), optional($.mixins)),
        $.mixins,
      ),

    mixins: ($) => seq("with", commaSep1($.type)),

    interfaces: ($) => seq("implements", commaSep1($.type)),

    mixin_application_class: ($) =>
      seq(
        $.identifier,
        optional($.type_parameters),
        "=",
        $.mixin_application,
        ";",
      ),

    mixin_application: ($) =>
      seq($.type, $.mixins, optional($.interfaces)),

    // --- Mixins ---

    mixin_declaration: ($) =>
      seq(
        optional($._metadata),
        optional($._class_modifiers),
        "mixin",
        field("name", $.identifier),
        $._mixin_tail,
      ),

    _mixin_tail: ($) =>
      seq(
        optional(field("type_parameters", $.type_parameters)),
        optional(seq("on", commaSep1($.type))),
        $._interfaces_and_body,
      ),

    // --- Extensions ---

    extension_declaration: ($) =>
      seq(
        optional($._metadata),
        "extension",
        $._extension_definition,
      ),

    _extension_definition: ($) =>
      seq(
        optional(field("name", $.identifier)),
        optional(field("type_parameters", $.type_parameters)),
        "on",
        field("class", $.type),
        choice(field("body", $.class_body), ";"),
      ),

    // --- Extension types (Dart 3.3) ---

    extension_type_declaration: ($) =>
      seq(
        optional($._metadata),
        "extension",
        "type",
        primaryConstructorHeader($, field("type_parameters", $.type_parameters), true),
        $._interfaces_and_body,
      ),

    // --- Enums (enhanced, Dart 2.17) ---

    enum_declaration: ($) =>
      seq(
        optional($._metadata),
        "enum",
        primaryConstructorHeader($, $.type_parameters),
        $._enum_tail,
      ),

    _enum_tail: ($) =>
      seq(
        optional($.mixins),
        optional($.interfaces),
        choice(field("body", $.enum_body), ";"),
      ),

    enum_body: ($) =>
      seq(
        "{",
        commaSep1TrailingComma($.enum_constant),
        optional(
          seq(
            ";",
            repeat($.class_member),
          ),
        ),
        "}",
      ),

    enum_constant: ($) => seq(optional($._metadata), field("name", $.identifier), optional($._enum_arguments)),

    _enum_arguments: ($) =>
      seq(optional($.type_arguments), optional(seq(".", choice($.identifier, "new"))), $.arguments),

    // --- Typedefs ---

    type_alias: ($) =>
      seq(optional($._metadata), "typedef", $._type_alias_definition),

    _type_alias_definition: ($) =>
      choice(
        seq(optional($.type), $._type_name, $._formal_parameter_part, ";"),
        seq($._type_name, optional($.type_parameters), "=", $.type, ";"),
      ),

    function_declaration: ($) =>
      seq(
        optional($._metadata),
        optional($.external),
        field("signature", choice($.function_signature, $.getter_signature, $.setter_signature)),
        choice(field("body", $.function_body), ";"),
      ),

    top_level_variable_declaration: ($) =>
      seq(optional($._metadata), optional($.external), $._final_const_var_or_type, $.initialized_identifier_list, ";"),

    // ========================================================================
    // Patterns (Phase 10 - Dart 3.0)
    // ========================================================================

    _guarded_pattern: ($) =>
      seq($._pattern, optional(seq("when", $._expression))),

    _pattern: ($) => $._logical_or_pattern,

    _logical_or_pattern: ($) =>
      seq($._logical_and_pattern, repeat(seq($.or_operator, $._logical_and_pattern))),

    _logical_and_pattern: ($) =>
      seq($._relational_pattern, repeat(seq($.and_operator, $._relational_pattern))),

    _relational_pattern: ($) =>
      prec(
        PREC.RELATIONAL,
        choice(
          // Dart allows no cascade here, but accepting one lets these parse states merge with those of other expressions.
          seq(choice($.relational_operator, $.equality_operator), $._real_expression, repeat($.cascade_section)),
          $._unary_pattern,
        ),
      ),

    _unary_pattern: ($) =>
      choice(
        $.cast_pattern,
        $.null_check_pattern,
        $.null_assert_pattern,
        $._primary_pattern,
      ),

    _primary_pattern: ($) =>
      choice(
        // The statement tells a new variable in `var (a, b) = c` from the constant in `case (a, b)`.
        $.identifier,
        $.constant_pattern,
        $.variable_pattern,
        $._parenthesized_pattern,
        $.list_pattern,
        $.map_pattern,
        $.record_pattern,
        $.object_pattern,
      ),

    cast_pattern: ($) => seq($._primary_pattern, "as", field("type", $.type)),

    null_check_pattern: ($) => seq($._primary_pattern, "?"),

    null_assert_pattern: ($) => seq($._primary_pattern, "!"),

    constant_pattern: ($) =>
      choice(
        $.true,
        $.false,
        $.null_literal,
        seq(optional("-"), choice($.decimal_integer_literal, $.hex_integer_literal, $.decimal_floating_point_literal)),
        seq($.string_literal, optional(seq(".", $.identifier))),
        $.symbol_literal,
        $.qualified,
        $.const_object_expression,
        seq("const", optional($.type_arguments), $._list_elements),
        seq("const", optional($.type_arguments), $._set_or_map_elements),
        seq("const", "(", $._expression, ")"),
        seq("const", $._record_literal_no_const),
        seq(".", choice($.identifier, alias("new", $.identifier))),
        constantShorthand($),
      ),

    variable_pattern: ($) => seq($._final_var_or_type, field("name", $.identifier)),

    _parenthesized_pattern: ($) => seq("(", $._pattern, ")"),

    list_pattern: ($) =>
      prec.dynamic(1, seq(
        optional($.type_arguments),
        "[",
        commaSepTrailingComma(choice($._pattern, $.rest_pattern)),
        "]",
      )),

    rest_pattern: ($) => seq($.spread_operator, optional($._pattern)),

    map_pattern: ($) =>
      prec.dynamic(1, seq(
        optional($.type_arguments),
        "{",
        commaSepTrailingComma(choice(seq($._expression, ":", $._pattern), $.rest_pattern)),
        "}",
      )),

    record_pattern: ($) => seq("(", commaSepTrailingComma($._pattern_field), ")"),

    _pattern_field: ($) => seq(optional(choice($.label, ":")), $._pattern),

    object_pattern: ($) =>
      prec.dynamic(1, seq(
        $._type_name,
        optional($.type_arguments),
        "(",
        commaSepTrailingComma($._pattern_field),
        ")",
      )),

    pattern_variable_declaration: ($) =>
      seq(
        choice("final", "var"),
        $._outer_pattern,
        "=",
        $._expression,
      ),

    _outer_pattern: ($) =>
      choice(
        $._parenthesized_pattern,
        $.list_pattern,
        $.map_pattern,
        $.record_pattern,
        $.object_pattern,
      ),

    pattern_assignment: ($) => seq($._outer_pattern, "=", $._expression),

    // ========================================================================
    // Identifiers and helpers
    // ========================================================================

    _identifier_or_new: ($) => choice($.identifier, "new"),

    label: ($) => seq($.identifier, ":"),

    // The raw regex for word-like tokens - used as the `word` rule
    _name: (_) => /[a-zA-Z_$][\w$]*/,

    // Dart built-in identifiers (category 2) and context keywords (category 3)
    _built_in_identifier: (_) =>
      choice(
        // Category 2: built-in identifiers
        "abstract", "as", "covariant", "deferred",
        "export", "external", "factory", "Function", "get", "implements",
        "import", "interface", "late", "library", "mixin",
        "operator", "part", "required", "set", "show",
        "static", "typedef",
        // Category 3: context keywords
        prec(-1, "await"), "hide", "native", "on", "sealed", "when", "base", "type",
      ),

    identifier: ($) => choice($._name, prec.dynamic(-1, $._built_in_identifier)),
  },
});

function escapeSequence(anyChar) {
  return token.immediate(seq("\\", choice(
    anyChar,
    /x[0-9a-fA-F]{2}/,
    /u[0-9a-fA-F]{4}/,
    /u\{[0-9a-fA-F]+\}/,
  )));
}

function constantShorthand($) {
  return seq("const", ".", choice($.identifier, "new"), $.arguments);
}

function generativeConstructorHead($) {
  return choice(
    field("name", seq($.identifier, optional(seq(".", $._identifier_or_new)))),
    seq("new", optional(field("name", $.identifier))),
  );
}

function factoryConstructorHead($) {
  return choice(
    seq("factory", field("name", seq($.identifier, optional(seq(".", $._identifier_or_new))))),
    prec.dynamic(1, "factory"),
  );
}

function primaryConstructorHeader($, typeParameters, constructorRequired = false) {
  const name = seq(field("name", $.identifier), optional(typeParameters));
  return seq(optional("const"), name, constructorRequired ? $.primary_constructor : optional($.primary_constructor));
}

function sep1(rule, separator) {
  return seq(rule, repeat(seq(separator, rule)));
}

function assignmentExpression($, expression) {
  return prec.right(
    PREC.ASSIGNMENT,
    seq(
      field("left", $._assignable_expression),
      field("operator", $._assignment_operator),
      field("right", expression),
    ),
  );
}
