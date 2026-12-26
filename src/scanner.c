#include "tree_sitter/alloc.h"
#include "tree_sitter/parser.h"

#include <string.h>

enum TokenType {
  STRING_START,
  STRING_CONTENT,
  STRING_END,
  COMMENT,
  INTERPOLATION_START,
  INSTANTIATION_CLOSE,
  COMPOUND_ASSIGNMENT_OPERATOR,
  EQUALITY_OPERATOR,
  INCREMENT_OPERATOR,
  CASCADE_OPERATOR,
  SPREAD_OPERATOR,
  NULL_AWARE_DOT,
  IF_NULL_OPERATOR,
  AND_OPERATOR,
  OR_OPERATOR,
  LESS_OR_EQUAL,
  LEFT_SHIFT,
  INTEGER_DIVISION,
  // Unused by grammar rules, so it is valid only during error recovery.
  ERROR_RECOVERY,
};

// The delimiters of the enclosing strings, innermost in the lowest bits. A push past 16 levels drops the outermost.
typedef uint64_t Delimiters;
enum {
  DOUBLE_QUOTE = 1,
  TRIPLE = 2,
  RAW = 4,
  PRESENT = 8,
  DELIMITER_BITS = 4,
  DELIMITER_MASK = 15,
};

void *tree_sitter_dart_external_scanner_create(void) { return ts_calloc(1, sizeof(Delimiters)); }
void tree_sitter_dart_external_scanner_destroy(void *payload) { ts_free(payload); }
unsigned tree_sitter_dart_external_scanner_serialize(void *payload, char *buffer) {
  if (*(Delimiters *)payload == 0) return 0;
  memcpy(buffer, payload, sizeof(Delimiters));
  return sizeof(Delimiters);
}
void tree_sitter_dart_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  *(Delimiters *)payload = 0;
  if (length > 0) memcpy(payload, buffer, sizeof(Delimiters));
}

static bool scan_string_part(TSLexer *lexer, Delimiters *delimiters);
static bool accept_rest_of_triple_quote(TSLexer *lexer, int32_t quote);
static bool starts_interpolation(int32_t c);
static bool scan_string_start(TSLexer *lexer, Delimiters *delimiters, bool recovering);
static bool end_string(TSLexer *lexer, Delimiters *delimiters);
static bool scan_instantiation_close(TSLexer *lexer);
static bool skip_trivia(TSLexer *lexer);
static bool scan_operator_or_comment(TSLexer *lexer, const bool *valid_symbols);
static bool is_operator_start(int32_t c);
static enum TokenType scan_operator_rest(TSLexer *lexer, int32_t first);
static enum TokenType scan_doubled_operator_rest(TSLexer *lexer, int32_t character);
static bool accept(TSLexer *lexer, int32_t character);
static bool skip_comment(TSLexer *lexer);
static bool scan_block_comment_body(TSLexer *lexer);
static inline bool at_eof(TSLexer *lexer);
static inline bool is_whitespace(int32_t c);
static inline void advance(TSLexer *lexer);

bool tree_sitter_dart_external_scanner_scan(void *payload, TSLexer *lexer,
                                                  const bool *valid_symbols) {
  const bool recovering = valid_symbols[ERROR_RECOVERY];
  if (valid_symbols[STRING_CONTENT] && !recovering) return scan_string_part(lexer, payload);

  while (is_whitespace(lexer->lookahead)) lexer->advance(lexer, true);

  if (valid_symbols[INSTANTIATION_CLOSE] && !recovering && lexer->lookahead == '>') {
    return scan_instantiation_close(lexer);
  }

  if (valid_symbols[STRING_START] && (lexer->lookahead == '"' || lexer->lookahead == '\'' || lexer->lookahead == 'r')) {
    return scan_string_start(lexer, payload, recovering);
  }

  return scan_operator_or_comment(lexer, valid_symbols);
}

static bool scan_operator_or_comment(TSLexer *lexer, const bool *valid_symbols) {
  const int32_t first = lexer->lookahead;
  if (first == '/') {
    lexer->result_symbol = COMMENT;
    if (skip_comment(lexer)) return true;
  } else if (is_operator_start(first)) {
    advance(lexer);
  } else {
    return false;
  }
  const enum TokenType symbol = scan_operator_rest(lexer, first);
  if (symbol == ERROR_RECOVERY) return false;
  lexer->mark_end(lexer);
  lexer->result_symbol = symbol;
  return valid_symbols[symbol];
}

static bool is_operator_start(int32_t c) {
  switch (c) {
    case '!':
    case '%':
    case '&':
    case '*':
    case '+':
    case '-':
    case '.':
    case '<':
    case '=':
    case '?':
    case '^':
    case '|':
    case '~':
      return true;
    default:
      return false;
  }
}

// Reads the longest operator, as Dart does, also where the grammar accepts only a prefix of it. Returns ERROR_RECOVERY
// if the internal lexer reads the operator.
static enum TokenType scan_operator_rest(TSLexer *lexer, int32_t first) {
  if (first == '~') {
    if (!accept(lexer, '/')) return ERROR_RECOVERY;
    return accept(lexer, '=') ? COMPOUND_ASSIGNMENT_OPERATOR : INTEGER_DIVISION;
  }
  if (first != '.' && first != '?' && accept(lexer, '=')) {
    if (first == '=' || first == '!') return EQUALITY_OPERATOR;
    return first == '<' ? LESS_OR_EQUAL : COMPOUND_ASSIGNMENT_OPERATOR;
  }
  if (first == '?' && accept(lexer, '.')) return accept(lexer, '.') ? CASCADE_OPERATOR : NULL_AWARE_DOT;
  return accept(lexer, first) ? scan_doubled_operator_rest(lexer, first) : ERROR_RECOVERY;
}

static enum TokenType scan_doubled_operator_rest(TSLexer *lexer, int32_t character) {
  switch (character) {
    case '?':
      return accept(lexer, '=') ? COMPOUND_ASSIGNMENT_OPERATOR : IF_NULL_OPERATOR;
    case '<':
      return accept(lexer, '=') ? COMPOUND_ASSIGNMENT_OPERATOR : LEFT_SHIFT;
    case '+':
    case '-':
      return INCREMENT_OPERATOR;
    case '&':
      return AND_OPERATOR;
    case '|':
      return OR_OPERATOR;
    case '.':
      if (!accept(lexer, '.')) return CASCADE_OPERATOR;
      accept(lexer, '?');
      return SPREAD_OPERATOR;
    default:
      return ERROR_RECOVERY;
  }
}

static bool accept(TSLexer *lexer, int32_t character) {
  if (lexer->lookahead != character) return false;
  advance(lexer);
  return true;
}

static bool scan_string_part(TSLexer *lexer, Delimiters *delimiters) {
  const int32_t quote = *delimiters & DOUBLE_QUOTE ? '"' : '\'';
  const bool triple = *delimiters & TRIPLE;
  const bool raw = *delimiters & RAW;
  lexer->result_symbol = STRING_CONTENT;
  for (bool has_content = false;; has_content = true) {
    const int32_t c = lexer->lookahead;
    // Every character that can end the content is marked before it is read.
    if (c == quote || c == '$' || c == '\\' || c == '\n' || c == '\r' || c == 0) lexer->mark_end(lexer);
    if (c == '\\' && !raw) return has_content;
    // A missing quote ends the string at its line, so that the code after it keeps its tree.
    const bool unterminated = at_eof(lexer) || (!triple && (c == '\n' || c == '\r'));
    if (!unterminated) advance(lexer);
    if (unterminated || (c == quote && (!triple || accept_rest_of_triple_quote(lexer, quote)))) {
      return has_content || end_string(lexer, delimiters);
    }
    if (c == '$' && !raw && starts_interpolation(lexer->lookahead)) {
      if (has_content) return true;
      lexer->mark_end(lexer);
      lexer->result_symbol = INTERPOLATION_START;
      return true;
    }
  }
}

static bool accept_rest_of_triple_quote(TSLexer *lexer, int32_t quote) {
  return accept(lexer, quote) && accept(lexer, quote);
}

static bool starts_interpolation(int32_t c) { return c == '{' || c == '_' || (((uint32_t)c | 32u) - 'a') < 26u; }

static bool scan_string_start(TSLexer *lexer, Delimiters *delimiters, bool recovering) {
  Delimiters delimiter = PRESENT;
  if (lexer->lookahead == 'r') {
    delimiter |= RAW;
    advance(lexer);
  }
  const int32_t quote = lexer->lookahead;
  if (quote != '"' && quote != '\'') return false;
  if (quote == '"') delimiter |= DOUBLE_QUOTE;
  advance(lexer);
  lexer->mark_end(lexer);
  if (lexer->lookahead == quote) {
    advance(lexer);
    if (lexer->lookahead == quote) {
      advance(lexer);
      delimiter |= TRIPLE;
    }
  }
  if (recovering && !(delimiter & RAW) && ((*delimiters ^ delimiter) & DELIMITER_MASK & ~RAW) == 0) {
    return end_string(lexer, delimiters);
  }
  if (delimiter & TRIPLE) lexer->mark_end(lexer);
  *delimiters = *delimiters << DELIMITER_BITS | delimiter;
  lexer->result_symbol = STRING_START;
  return true;
}

static bool end_string(TSLexer *lexer, Delimiters *delimiters) {
  lexer->mark_end(lexer);
  lexer->result_symbol = STRING_END;
  *delimiters >>= DELIMITER_BITS;
  return true;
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
  // An unterminated comment extends to the end of the input. Rejecting it would read the rest of the input again for each
  // later "/*".
  return true;
}

static inline bool at_eof(TSLexer *lexer) {
  return lexer->lookahead == 0 && lexer->eof(lexer);
}

static inline bool is_whitespace(int32_t c) {
  return c == ' ' || ((uint32_t)c - '\t') < 5u;
}

static inline void advance(TSLexer *lexer) { lexer->advance(lexer, false); }
