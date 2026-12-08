/**
 * Deterministic WhatsApp-style Rich-Text & Explicit Code Formatter Parser
 *
 * CRITICAL PRINCIPLE:
 * Never infer formatting or code intent from programming syntax (semicolons,
 * braces, SQL, HTML, JSON, JS keywords). Formatting ONLY activates when the
 * user explicitly supplies valid delimiters:
 *   - ```lang?\n...\n```  -> CODE_BLOCK
 *   - `code`              -> INLINE_CODE
 *   - '''monospace'''     -> MONOSPACE
 *   - *bold*              -> BOLD
 *   - _italic_            -> ITALIC
 *   - ~strikethrough~     -> STRIKETHROUGH
 *   - ||spoiler||         -> SPOILER
 *   - > quote             -> BLOCKQUOTE
 *   - - item / * item     -> BULLETED_LIST
 *   - 1. item             -> NUMBERED_LIST
 *
 * Unmatched delimiters, escaped delimiters (\*, \_, \~, \`, \|), URLs, and
 * asterisks in ordinary math/SQL (e.g. "SELECT * FROM users", "2 * 3 = 6")
 * are preserved verbatim as ordinary TEXT.
 */

export type RichTextNode =
  | { type: 'TEXT'; text: string }
  | { type: 'BOLD'; children: RichTextNode[] }
  | { type: 'ITALIC'; children: RichTextNode[] }
  | { type: 'STRIKETHROUGH'; children: RichTextNode[] }
  | { type: 'MONOSPACE'; text: string }
  | { type: 'INLINE_CODE'; text: string }
  | { type: 'CODE_BLOCK'; language?: string; text: string }
  | { type: 'BLOCKQUOTE'; children: RichTextNode[] }
  | { type: 'SPOILER'; children: RichTextNode[] }
  | { type: 'BULLETED_LIST'; items: RichTextNode[][] }
  | { type: 'NUMBERED_LIST'; items: { number: number; children: RichTextNode[] }[] };

export interface RichTextDocument {
  version: 1;
  type: 'TEXT_MESSAGE';
  nodes: RichTextNode[];
}

const MAX_INLINE_DEPTH = 4;

/**
 * Find matching closing delimiter on the same paragraph/text without crossing newlines,
 * respecting backslash escapes and boundary rules so ordinary "*" or "_" in URLs/SQL
 * are never accidentally formatted.
 */
function findClosingDelimiter(
  input: string,
  startIdx: number,
  delim: string
): number {
  const len = input.length;
  const dLen = delim.length;
  for (let i = startIdx; i <= len - dLen; i++) {
    if (input[i] === '\\' && i + 1 < len) {
      i++; // skip escaped character
      continue;
    }
    if (input[i] === '\n') {
      // Single-line inline delimiters never span across newlines
      return -1;
    }
    if (input.slice(i, i + dLen) === delim) {
      // Require non-whitespace immediately before closing delimiter (for *, _, ~)
      if (delim === '*' || delim === '_' || delim === '~') {
        const prev = i > 0 ? input[i - 1] : ' ';
        const next = i + dLen < len ? input[i + dLen] : ' ';
        if (/\s/.test(prev)) continue;
        // For '_', do not close inside snake_case identifiers like my_var_name
        if (delim === '_' && /[a-zA-Z0-9]/.test(next)) continue;
      }
      // Must have at least 1 char inside
      if (i > startIdx) return i;
    }
  }
  return -1;
}

/**
 * Check if an opening inline delimiter at `idx` is at a valid word/punctuation boundary
 * and not immediately followed by whitespace (prevents "SELECT * FROM" or "a * b" or URLs).
 */
function isValidOpeningBoundary(input: string, idx: number, delim: string): boolean {
  const dLen = delim.length;
  if (idx + dLen >= input.length) return false;
  const next = input[idx + dLen];
  if ((delim === '*' || delim === '_' || delim === '~') && /\s/.test(next)) {
    return false;
  }
  const prev = idx > 0 ? input[idx - 1] : ' ';
  if (delim === '_') {
    // Avoid matching mid-identifier or mid-URL like foo_bar_baz or https://a.com/x_y_z
    if (/[a-zA-Z0-9:/]/.test(prev)) return false;
  } else if (delim === '*' || delim === '~') {
    // Avoid matching inside URLs like https://example.com/~user~
    const beforeSlice = input.slice(Math.max(0, idx - 60), idx);
    if (/https?:\/\/\S*$/.test(beforeSlice)) return false;
  }
  return true;
}

export function parseInlineFormatting(input: string, depth = 0): RichTextNode[] {
  if (!input) return [];
  if (depth >= MAX_INLINE_DEPTH) {
    return [{ type: 'TEXT', text: input }];
  }

  const nodes: RichTextNode[] = [];
  let textBuf = '';
  let i = 0;

  const flushText = () => {
    if (textBuf) {
      nodes.push({ type: 'TEXT', text: textBuf });
      textBuf = '';
    }
  };

  while (i < input.length) {
    // Escaped delimiter: \*, \_, \~, \`, \|, \'
    if (input[i] === '\\' && i + 1 < input.length && '*_~`|\\\''.includes(input[i + 1])) {
      textBuf += input[i + 1];
      i += 2;
      continue;
    }

    // Preserve URLs intact so underscores/tildes inside URLs are never parsed
    if (input.startsWith('http://', i) || input.startsWith('https://', i)) {
      const rest = input.slice(i);
      const urlMatch = rest.match(/^https?:\/\/[^\s<>()]+/);
      if (urlMatch) {
        textBuf += urlMatch[0];
        i += urlMatch[0].length;
        continue;
      }
    }

    // 1. Inline code: `code` (no nested formatting inside code)
    if (input[i] === '`' && !input.startsWith('```', i)) {
      const close = findClosingDelimiter(input, i + 1, '`');
      if (close !== -1) {
        flushText();
        nodes.push({ type: 'INLINE_CODE', text: input.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    // 2. Monospace: '''monospace'''
    if (input.startsWith("'''", i)) {
      const close = findClosingDelimiter(input, i + 3, "'''");
      if (close !== -1) {
        flushText();
        nodes.push({ type: 'MONOSPACE', text: input.slice(i + 3, close) });
        i = close + 3;
        continue;
      }
    }

    // 3. Spoiler: ||hidden||
    if (input.startsWith('||', i)) {
      const close = findClosingDelimiter(input, i + 2, '||');
      if (close !== -1) {
        flushText();
        nodes.push({
          type: 'SPOILER',
          children: parseInlineFormatting(input.slice(i + 2, close), depth + 1),
        });
        i = close + 2;
        continue;
      }
    }

    // 4. Bold (*text*), Italic (_text_), Strikethrough (~text~)
    const ch = input[i];
    if ((ch === '*' || ch === '_' || ch === '~') && isValidOpeningBoundary(input, i, ch)) {
      const close = findClosingDelimiter(input, i + 1, ch);
      if (close !== -1) {
        flushText();
        const inner = parseInlineFormatting(input.slice(i + 1, close), depth + 1);
        nodes.push({
          type: ch === '*' ? 'BOLD' : ch === '_' ? 'ITALIC' : 'STRIKETHROUGH',
          children: inner,
        });
        i = close + 1;
        continue;
      }
    }

    textBuf += input[i];
    i++;
  }

  flushText();
  return nodes;
}

/**
 * Parse a complete message string into block + inline RichTextNodes.
 * Guarantees ordinary text (even containing JS, HTML, SQL, JSON) stays plain TEXT.
 */
export function parseRichMessage(raw: string): RichTextDocument {
  if (!raw) {
    return { version: 1, type: 'TEXT_MESSAGE', nodes: [] };
  }

  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const nodes: RichTextNode[] = [];
  let textLines: string[] = [];

  const flushTextLines = () => {
    if (textLines.length === 0) return;
    const joined = textLines.join('\n');
    const inline = parseInlineFormatting(joined);
    nodes.push(...inline);
    textLines = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // 1. Explicit fenced code block: ```lang? ... ```
    const fenceOpen = line.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceOpen) {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^```\s*$/.test(lines[j])) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        flushTextLines();
        if (nodes.length > 0) {
          // preserve separation newline cleanly
        }
        const codeContent = lines.slice(i + 1, closeIdx).join('\n');
        nodes.push({
          type: 'CODE_BLOCK',
          language: fenceOpen[1] ? fenceOpen[1].toLowerCase() : undefined,
          text: codeContent,
        });
        i = closeIdx + 1;
        continue;
      }
    }

    // Single-line fenced code block: ```code```
    const inlineFence = line.match(/^```([^`]+)```\s*$/);
    if (inlineFence) {
      flushTextLines();
      nodes.push({
        type: 'CODE_BLOCK',
        text: inlineFence[1],
      });
      i++;
      continue;
    }

    // 2. Blockquote: lines starting with "> "
    if (/^>\s?/.test(line)) {
      flushTextLines();
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      nodes.push({
        type: 'BLOCKQUOTE',
        children: parseInlineFormatting(quoteLines.join('\n')),
      });
      continue;
    }

    // 3. Bulleted list: lines starting with "- " or "• "
    if (/^(?:-|•)\s+/.test(line)) {
      flushTextLines();
      const items: RichTextNode[][] = [];
      while (i < lines.length && /^(?:-|•)\s+/.test(lines[i])) {
        items.push(parseInlineFormatting(lines[i].replace(/^(?:-|•)\s+/, '')));
        i++;
      }
      nodes.push({ type: 'BULLETED_LIST', items });
      continue;
    }

    // 4. Numbered list: lines starting with "1. ", "2. ", etc.
    if (/^\d+\.\s+/.test(line)) {
      flushTextLines();
      const items: { number: number; children: RichTextNode[] }[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        const m = lines[i].match(/^(\d+)\.\s+(.*)$/);
        if (m) {
          items.push({
            number: parseInt(m[1], 10),
            children: parseInlineFormatting(m[2]),
          });
        }
        i++;
      }
      nodes.push({ type: 'NUMBERED_LIST', items });
      continue;
    }

    textLines.push(line);
    i++;
  }

  flushTextLines();
  return { version: 1, type: 'TEXT_MESSAGE', nodes };
}
