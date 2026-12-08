import React from 'react';
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  FileCode2,
  Quote,
  List,
  ListOrdered,
  EyeOff,
  Type,
  Eye,
  FileJson,
} from 'lucide-react';
import { clsx } from 'clsx';

export type FormatActionId =
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'monospace'
  | 'inline_code'
  | 'code_block'
  | 'blockquote'
  | 'bulleted_list'
  | 'numbered_list'
  | 'spoiler';

interface FormattingToolbarProps {
  onFormat: (action: FormatActionId) => void;
  showPreview: boolean;
  onTogglePreview: () => void;
  canAuthorStructured?: boolean;
  onOpenStructuredAuthor?: () => void;
}

const ITEMS: {
  id: FormatActionId;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}[] = [
  { id: 'bold', label: 'Bold (*text*)', icon: Bold },
  { id: 'italic', label: 'Italic (_text_)', icon: Italic },
  { id: 'strikethrough', label: 'Strikethrough (~text~)', icon: Strikethrough },
  { id: 'monospace', label: "Monospace ('''text''')", icon: Type },
  { id: 'inline_code', label: 'Inline Code (`code`)', icon: Code },
  { id: 'code_block', label: 'Code Block (```)', icon: FileCode2 },
  { id: 'blockquote', label: 'Blockquote (> )', icon: Quote },
  { id: 'bulleted_list', label: 'Bulleted List (- )', icon: List },
  { id: 'numbered_list', label: 'Numbered List (1. )', icon: ListOrdered },
  { id: 'spoiler', label: 'Spoiler (||text||)', icon: EyeOff },
];

export function applyFormatToValue(
  value: string,
  selStart: number,
  selEnd: number,
  action: FormatActionId
): { nextValue: string; nextCursorStart: number; nextCursorEnd: number } {
  const before = value.slice(0, selStart);
  const selected = value.slice(selStart, selEnd);
  const after = value.slice(selEnd);

  const wrapInline = (prefix: string, suffix: string) => {
    // Toggle off if selection is already wrapped with the exact delimiter
    if (
      selected.length > 0 &&
      before.endsWith(prefix) &&
      after.startsWith(suffix)
    ) {
      const nextValue =
        before.slice(0, -prefix.length) + selected + after.slice(suffix.length);
      const start = selStart - prefix.length;
      return { nextValue, nextCursorStart: start, nextCursorEnd: start + selected.length };
    }
    const nextValue = `${before}${prefix}${selected}${suffix}${after}`;
    const start = selStart + prefix.length;
    return { nextValue, nextCursorStart: start, nextCursorEnd: start + selected.length };
  };

  const prefixLines = (linePrefix: string, numbered = false) => {
    const target = selected || '';
    const lines = target.split('\n');
    const formatted = lines
      .map((line, i) => (numbered ? `${i + 1}. ${line}` : `${linePrefix}${line}`))
      .join('\n');
    const needsLeadingNl = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
    const nextValue = `${before}${needsLeadingNl}${formatted}${after}`;
    const start = before.length + needsLeadingNl.length;
    return { nextValue, nextCursorStart: start, nextCursorEnd: start + formatted.length };
  };

  switch (action) {
    case 'bold':
      return wrapInline('*', '*');
    case 'italic':
      return wrapInline('_', '_');
    case 'strikethrough':
      return wrapInline('~', '~');
    case 'monospace':
      return wrapInline("'''", "'''");
    case 'inline_code':
      return wrapInline('`', '`');
    case 'spoiler':
      return wrapInline('||', '||');
    case 'code_block': {
      const needsNlBefore = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
      const needsNlAfter = after.length > 0 && !after.startsWith('\n') ? '\n' : '';
      const prefix = `${needsNlBefore}\`\`\`\n`;
      const suffix = `\n\`\`\`${needsNlAfter}`;
      const nextValue = `${before}${prefix}${selected}${suffix}${after}`;
      const start = before.length + prefix.length;
      return { nextValue, nextCursorStart: start, nextCursorEnd: start + selected.length };
    }
    case 'blockquote':
      return prefixLines('> ', false);
    case 'bulleted_list':
      return prefixLines('- ', false);
    case 'numbered_list':
      return prefixLines('1. ', true);
  }
}

export const FormattingToolbar: React.FC<FormattingToolbarProps> = ({
  onFormat,
  showPreview,
  onTogglePreview,
  canAuthorStructured,
  onOpenStructuredAuthor,
}) => {
  return (
    <div
      className="flex items-center gap-1 px-2 py-1.5 border-b border-zinc-200 dark:border-white/10 bg-zinc-50/95 dark:bg-[#12121a]/95 overflow-x-auto no-scrollbar"
      data-testid="formatting-toolbar"
    >
      {ITEMS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => onFormat(id)}
          title={label}
          aria-label={label}
          className="p-1.5 rounded-lg text-zinc-700 hover:text-zinc-950 hover:bg-zinc-200/70 dark:text-white/75 dark:hover:text-white dark:hover:bg-white/10 transition-colors shrink-0"
        >
          <Icon size={15} />
        </button>
      ))}
      <div className="h-4 w-px bg-zinc-300 dark:bg-white/10 mx-1 shrink-0" />
      <button
        type="button"
        onClick={onTogglePreview}
        title="Preview formatted message"
        aria-label="Preview formatted message"
        className={clsx(
          'px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors shrink-0',
          showPreview
            ? 'bg-[#ff1493] text-white'
            : 'text-zinc-700 hover:text-zinc-950 hover:bg-zinc-200/70 dark:text-white/75 dark:hover:text-white dark:hover:bg-white/10'
        )}
      >
        <Eye size={13} />
        <span>Preview</span>
      </button>
      {canAuthorStructured && onOpenStructuredAuthor && (
        <button
          type="button"
          onClick={onOpenStructuredAuthor}
          title="Author Structured Code Message"
          aria-label="Author Structured Code Message"
          className="px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 bg-pink-500/10 hover:bg-pink-500/20 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] text-[#c80e72] dark:text-pink-300 border border-pink-500/30 transition-colors shrink-0 ml-auto"
        >
          <FileJson size={13} />
          <span>Structured</span>
        </button>
      )}
    </div>
  );
};
