// frontend/src/components/chat/ExpandableMessageText.tsx
// Renders message text with collapsible "Read more" / "Read less" toggle.
// Handles URL detection, link opening via custom events, and SparklyMarkdown for bot messages.
import React, { useState, useRef, useEffect } from 'react';
import { SparklyMarkdown } from '../sparkly/SparklyMarkdown';
import { RichTextRenderer } from './RichTextRenderer';

interface Props {
  text: string;
  isSparkly?: boolean;
  className?: string;
}

const COLLAPSE_THRESHOLD_PX = 110;

export const ExpandableMessageText: React.FC<Props> = ({ text, isSparkly = false, className = '' }) => {
  const [expanded, setExpanded] = useState(false);
  const [needsCollapse, setNeedsCollapse] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    setNeedsCollapse(el.scrollHeight > COLLAPSE_THRESHOLD_PX);
  }, [text]);

  const containerStyle: React.CSSProperties = needsCollapse && !expanded
    ? { maxHeight: `${COLLAPSE_THRESHOLD_PX}px`, overflow: 'hidden' }
    : {};

  return (
    <div>
      <div ref={contentRef} style={containerStyle}>
        {isSparkly ? (
          <SparklyMarkdown content={text} className={className} />
        ) : (
          <RichTextRenderer text={text} className={className} />
        )}
      </div>
      {needsCollapse && (
        <button
          type="button"
          onClick={() => setExpanded((p) => !p)}
          style={{ color: '#ff1493', fontSize: '12px', fontWeight: 600, marginTop: '4px', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          {expanded ? 'Read less' : 'Read more'}
        </button>
      )}
    </div>
  );
};

export default ExpandableMessageText;
