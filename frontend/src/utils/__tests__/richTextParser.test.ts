import { describe, it, expect } from 'vitest';
import { parseRichMessage } from '../richTextParser';

describe('richTextParser — normal text protection & explicit formatting', () => {
  it('never converts ordinary text containing programming syntax into code', () => {
    const samples = [
      'I fixed the bug. The problem was const sparkle = true; and now everything works.',
      'function login() { if (user) { login(); } }',
      'SELECT * FROM users WHERE active = 1;',
      '<div>Hello</div>',
      '{"name":"Sparkle","ok":true}',
      'console.log("Hello"); 2 * 3 = 6; my_snake_case_var',
      'Check https://sparkleapp.com/docs/foo_bar_baz?a=1&b=2~test',
      'Multiline plain text\nwith semicolons;\nand braces { } 🚀✨',
    ];

    for (const s of samples) {
      const doc = parseRichMessage(s);
      expect(doc.nodes.every((n) => n.type === 'TEXT')).toBe(true);
      const joined = doc.nodes.map((n: any) => n.text).join('');
      expect(joined).toBe(s);
    }
  });

  it('parses explicit inline code and mixed ordinary text in one message', () => {
    const doc = parseRichMessage('The function uses `calculateTotal()` and returns `totalPrice`.');
    expect(doc.nodes).toEqual([
      { type: 'TEXT', text: 'The function uses ' },
      { type: 'INLINE_CODE', text: 'calculateTotal()' },
      { type: 'TEXT', text: ' and returns ' },
      { type: 'INLINE_CODE', text: 'totalPrice' },
      { type: 'TEXT', text: '.' },
    ]);
  });

  it('parses bold, italic, strikethrough, monospace, and spoiler', () => {
    const doc = parseRichMessage("*bold* _italic_ ~strike~ '''mono''' ||secret||");
    expect(doc.nodes.map((n) => n.type)).toEqual([
      'BOLD',
      'TEXT',
      'ITALIC',
      'TEXT',
      'STRIKETHROUGH',
      'TEXT',
      'MONOSPACE',
      'TEXT',
      'SPOILER',
    ]);
  });

  it('parses fenced multiline code blocks embedded between paragraphs', () => {
    const msg = [
      'The problem is here:',
      '```javascript',
      'function add(a, b) {',
      '  return a + b;',
      '}',
      '```',
      'You can now use it.',
    ].join('\n');

    const doc = parseRichMessage(msg);
    expect(doc.nodes.map((n) => n.type)).toEqual(['TEXT', 'CODE_BLOCK', 'TEXT']);
    const block = doc.nodes[1] as any;
    expect(block.language).toBe('javascript');
    expect(block.text).toBe('function add(a, b) {\n  return a + b;\n}');
  });

  it('parses blockquotes, bulleted lists, and numbered lists', () => {
    const msg = '> *Quoted* text\n- First item\n- Second item\n1. Step one\n2. Step two';
    const doc = parseRichMessage(msg);
    expect(doc.nodes.map((n) => n.type)).toEqual([
      'BLOCKQUOTE',
      'BULLETED_LIST',
      'NUMBERED_LIST',
    ]);
  });

  it('handles escaped delimiters and unmatched delimiters safely', () => {
    const doc = parseRichMessage('Literal \\*not bold\\* and unmatched *asterisk');
    expect(doc.nodes).toEqual([
      { type: 'TEXT', text: 'Literal *not bold* and unmatched *asterisk' },
    ]);
  });
});
