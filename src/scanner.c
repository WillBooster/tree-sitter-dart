#include "tree_sitter/parser.h"
#include "tree_sitter/alloc.h"

enum TokenType {
  TEMPLATE_CHARS_SINGLE,
  TEMPLATE_CHARS_DOUBLE,
  TEMPLATE_CHARS_SINGLE_SINGLE,
  TEMPLATE_CHARS_DOUBLE_SINGLE,
  TEMPLATE_CHARS_RAW_SLASH,
  COMMENT,
  ANNOTATION_OPEN_PAREN,
  INTERPOLATION_START,
  INSTANTIATION_CLOSE,
  ANNOTATION_END,
  ANNOTATION_DOT,
  ANNOTATION_TYPE_ARGUMENTS,
  ANNOTATION_ARGUMENTS_START,
  LANGUAGE_VERSION,
  LEGACY_CASE,
  MODERN_CASE,
  // Unused by grammar rules: enabled during error recovery, and emitted empty at illegal single-line string breaks.
  ERROR_RECOVERY,
};

enum CaseMode { UNVERSIONED = 0, MODERN = MODERN_CASE, LEGACY = LEGACY_CASE };

void *tree_sitter_dart_external_scanner_create(void) { return ts_calloc(1, sizeof(enum CaseMode)); }
void tree_sitter_dart_external_scanner_destroy(void *payload) { ts_free(payload); }
unsigned tree_sitter_dart_external_scanner_serialize(void *payload, char *buffer) {
  if (*(enum CaseMode *)payload == UNVERSIONED) return 0;
  buffer[0] = (char)*(enum CaseMode *)payload;
  return 1;
}
void tree_sitter_dart_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  *(enum CaseMode *)payload = length > 0 ? (enum CaseMode)buffer[0] : UNVERSIONED;
}

static bool scan_templates(TSLexer *lexer, const bool *valid_symbols);
static inline int step_template_char(TSLexer *lexer, int32_t quote, bool is_raw, bool single_line, bool recovery,
                                     bool has_content);
static inline bool stops_template(int32_t c, int32_t quote, bool is_raw, bool recovery);
static inline enum TokenType select_template_symbol(const bool *valid_symbols);
static inline bool finish_template(TSLexer *lexer, bool has_content);
static bool scan_annotation_boundary(TSLexer *lexer, const bool *valid_symbols);
static bool scan_interpolation_start(TSLexer *lexer);
static bool scan_comment(TSLexer *lexer, const bool *valid_symbols, enum CaseMode *mode);
static bool scan_version(TSLexer *lexer, enum CaseMode *mode);
static int scan_version_component(TSLexer *lexer);
static void skip_spaces(TSLexer *lexer);
static bool scan_instantiation_close(TSLexer *lexer);
static bool skip_trivia(TSLexer *lexer);
static bool skip_comment(TSLexer *lexer);
static bool scan_block_comment_body(TSLexer *lexer);
static inline bool at_eof(TSLexer *lexer);
static inline bool is_whitespace(int32_t c);
static inline void advance(TSLexer *lexer);

bool tree_sitter_dart_external_scanner_scan(void *payload, TSLexer *lexer,
                                                  const bool *valid_symbols) {
  enum CaseMode *mode = payload;
  const bool recovering = valid_symbols[ERROR_RECOVERY];
  if (*mode != UNVERSIONED && !recovering && valid_symbols[*mode]) {
    lexer->result_symbol = *mode;
    return true;
  }
  if (valid_symbols[INTERPOLATION_START] && !recovering && lexer->lookahead == '$') {
    return scan_interpolation_start(lexer);
  }
  if (recovering) {
    // Recovery keeps lexing a line break as the end of single-line string content, so only a comment may follow one.
    bool skipped_line_break = false;
    while (is_whitespace(lexer->lookahead)) {
      skipped_line_break |= lexer->lookahead == '\n' || lexer->lookahead == '\r';
      lexer->advance(lexer, true);
    }
    if (skipped_line_break && lexer->lookahead != '/') return false;
  }
  if (!(recovering && lexer->lookahead == '/') &&
      (valid_symbols[TEMPLATE_CHARS_DOUBLE] || valid_symbols[TEMPLATE_CHARS_SINGLE] ||
       valid_symbols[TEMPLATE_CHARS_DOUBLE_SINGLE] || valid_symbols[TEMPLATE_CHARS_SINGLE_SINGLE])) {
    return scan_templates(lexer, valid_symbols);
  }

  if (!recovering && (valid_symbols[ANNOTATION_END] ||
      valid_symbols[ANNOTATION_DOT] || valid_symbols[ANNOTATION_TYPE_ARGUMENTS] || valid_symbols[ANNOTATION_ARGUMENTS_START])) {
    return scan_annotation_boundary(lexer, valid_symbols);
  }

  if (valid_symbols[ANNOTATION_OPEN_PAREN] && lexer->lookahead == '(') {
    advance(lexer);
    lexer->mark_end(lexer);
    lexer->result_symbol = ANNOTATION_OPEN_PAREN;
    return true;
  }

  while (is_whitespace(lexer->lookahead)) lexer->advance(lexer, true);

  if (valid_symbols[INSTANTIATION_CLOSE] && !recovering && lexer->lookahead == '>') {
    return scan_instantiation_close(lexer);
  }

  if (lexer->lookahead == '/') {
    return scan_comment(lexer, valid_symbols, mode);
  }
  return false;
}

static bool scan_interpolation_start(TSLexer *lexer) {
  advance(lexer);
  int32_t next = lexer->lookahead;
  if (next != '{' && next != '_' && (((uint32_t)next | 32u) - 'a') >= 26u) return false;
  lexer->mark_end(lexer);
  lexer->result_symbol = INTERPOLATION_START;
  return true;
}

static bool scan_templates(TSLexer *lexer, const bool *valid_symbols) {
  enum TokenType symbol = select_template_symbol(valid_symbols);
  lexer->result_symbol = symbol;
  bool recovery = valid_symbols[ERROR_RECOVERY];
  bool is_raw = valid_symbols[TEMPLATE_CHARS_RAW_SLASH] && !recovery;
  bool single_line = valid_symbols[TEMPLATE_CHARS_DOUBLE_SINGLE] || valid_symbols[TEMPLATE_CHARS_SINGLE_SINGLE];
  int32_t quote = (symbol == TEMPLATE_CHARS_DOUBLE || symbol == TEMPLATE_CHARS_DOUBLE_SINGLE) ? '"' : '\'';
  for (bool has_content = false;; has_content = true) {
    int decision = step_template_char(lexer, quote, is_raw, single_line, recovery, has_content);
    if (decision >= 0) return decision != 0;
    advance(lexer);
  }
}

static inline int step_template_char(TSLexer *lexer, int32_t quote, bool is_raw, bool single_line, bool recovery,
                                     bool has_content) {
  int32_t c = lexer->lookahead;
  if (stops_template(c, quote, is_raw, recovery)) return finish_template(lexer, has_content);
  if (single_line && (c == '\n' || c == '\r')) {
    if (recovery) return 0;
    if (!has_content) lexer->result_symbol = ERROR_RECOVERY;
    lexer->mark_end(lexer);
    return 1;
  }
  if (at_eof(lexer)) return !recovery && finish_template(lexer, has_content);
  if (c != '\\') return -1;
  if (!is_raw) return finish_template(lexer, has_content);
  lexer->result_symbol = TEMPLATE_CHARS_RAW_SLASH;
  return -1;
}

static inline bool stops_template(int32_t c, int32_t quote, bool is_raw, bool recovery) {
  if (c == quote) return true;
  if (recovery && (c == '\'' || c == '"')) return true;
  return c == '$' && !is_raw;
}

static inline enum TokenType select_template_symbol(const bool *valid_symbols) {
  if (valid_symbols[TEMPLATE_CHARS_DOUBLE]) return TEMPLATE_CHARS_DOUBLE;
  if (valid_symbols[TEMPLATE_CHARS_SINGLE]) return TEMPLATE_CHARS_SINGLE;
  if (valid_symbols[TEMPLATE_CHARS_SINGLE_SINGLE]) return TEMPLATE_CHARS_SINGLE_SINGLE;
  return TEMPLATE_CHARS_DOUBLE_SINGLE;
}

static inline bool finish_template(TSLexer *lexer, bool has_content) {
  if (has_content) lexer->mark_end(lexer);
  return has_content;
}

static bool scan_annotation_boundary(TSLexer *lexer, const bool *valid_symbols) {
  lexer->mark_end(lexer);
  if (lexer->lookahead == '(' && valid_symbols[ANNOTATION_ARGUMENTS_START]) {
    lexer->result_symbol = ANNOTATION_ARGUMENTS_START;
    return true;
  }
  if (skip_trivia(lexer) && (lexer->lookahead == '.' || lexer->lookahead == '<')) {
    enum TokenType continuation = lexer->lookahead == '.' ? ANNOTATION_DOT : ANNOTATION_TYPE_ARGUMENTS;
    if (!valid_symbols[continuation]) return false;
    lexer->result_symbol = continuation;
    return true;
  }
  if (!valid_symbols[ANNOTATION_END]) return false;
  lexer->result_symbol = ANNOTATION_END;
  return true;
}

static bool scan_comment(TSLexer *lexer, const bool *valid_symbols, enum CaseMode *mode) {
  advance(lexer);
  lexer->result_symbol = COMMENT;
  if (lexer->lookahead == '/') {
    if (valid_symbols[LANGUAGE_VERSION] && !valid_symbols[ERROR_RECOVERY] && scan_version(lexer, mode)) return true;
    while (lexer->lookahead != '\n' && lexer->lookahead != '\r' && !at_eof(lexer)) advance(lexer);
    return true;
  }
  if (lexer->lookahead != '*') return false;
  advance(lexer);

  return scan_block_comment_body(lexer);
}

static bool scan_version(TSLexer *lexer, enum CaseMode *mode) {
  advance(lexer);
  skip_spaces(lexer);
  for (const char *p = "@dart"; *p; p++) {
    if (lexer->lookahead != *p) return false;
    advance(lexer);
  }
  skip_spaces(lexer);
  if (lexer->lookahead != '=') return false;
  advance(lexer);
  skip_spaces(lexer);
  int major = scan_version_component(lexer);
  if (major < 0 || lexer->lookahead != '.') return false;
  advance(lexer);
  if (scan_version_component(lexer) < 0) return false;
  skip_spaces(lexer);
  if (lexer->lookahead != '\n' && lexer->lookahead != '\r' && !at_eof(lexer)) return false;
  *mode = major == 2 ? LEGACY : MODERN;
  lexer->result_symbol = LANGUAGE_VERSION;
  return true;
}

static int scan_version_component(TSLexer *lexer) {
  if (lexer->lookahead < '0' || lexer->lookahead > '9') return -1;
  int value = 0;
  do {
    if (value < 3) value = value * 10 + lexer->lookahead - '0';
    advance(lexer);
  } while (lexer->lookahead >= '0' && lexer->lookahead <= '9');
  return value;
}

static void skip_spaces(TSLexer *lexer) {
  while (lexer->lookahead == ' ') advance(lexer);
}

static bool scan_instantiation_close(TSLexer *lexer) {
  advance(lexer);
  if (lexer->lookahead == '=') return false;
  lexer->mark_end(lexer);
  if (!skip_trivia(lexer)) return false;
  lexer->result_symbol = INSTANTIATION_CLOSE;
  switch (lexer->lookahead) {
    case '(':
    case ')':
    case ']':
    case '}':
    case ';':
    case ':':
    case ',':
      return true;
    case '.':
      advance(lexer);
      return lexer->lookahead != '.';
    case '=':
    case '!':
      advance(lexer);
      return lexer->lookahead == '=';
    default:
      return at_eof(lexer);
  }
}

static bool skip_trivia(TSLexer *lexer) {
  for (;;) {
    if (is_whitespace(lexer->lookahead)) {
      advance(lexer);
    } else if (lexer->lookahead == '/') {
      if (!skip_comment(lexer)) return false;
    } else {
      return true;
    }
  }
}

static bool skip_comment(TSLexer *lexer) {
  advance(lexer);
  if (lexer->lookahead == '/') {
    while (lexer->lookahead != '\n' && lexer->lookahead != '\r' && !at_eof(lexer)) advance(lexer);
    return true;
  }
  if (lexer->lookahead != '*') return false;
  advance(lexer);
  return scan_block_comment_body(lexer);
}

static bool scan_block_comment_body(TSLexer *lexer) {
  unsigned nesting_depth = 1;
  while (!at_eof(lexer)) {
    int32_t previous = lexer->lookahead;
    advance(lexer);
    if (previous == '*' && lexer->lookahead == '/') {
      advance(lexer);
      if (--nesting_depth == 0) return true;
    } else if (previous == '/' && lexer->lookahead == '*') {
      advance(lexer);
      nesting_depth++;
    }
  }
  return false;
}

static inline bool at_eof(TSLexer *lexer) {
  return lexer->lookahead == 0 && lexer->eof(lexer);
}

static inline bool is_whitespace(int32_t c) {
  return c == ' ' || ((uint32_t)c - '\t') < 5u;
}

static inline void advance(TSLexer *lexer) { lexer->advance(lexer, false); }
