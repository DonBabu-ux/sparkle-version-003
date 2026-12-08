import { useMemo, useState } from 'react';
import { X, FileJson, LayoutTemplate, Send, Eye, AlertCircle } from 'lucide-react';
import api from '../../api/api';
import { showError, showSuccess } from '../../utils/toast';
import {
  StructuredCodeMessageCard,
  type StructuredCardType,
  type StructuredCodePayload,
} from './StructuredCodeMessageCard';

interface StructuredCodeAuthorModalProps {
  chatId: string;
  onClose: () => void;
  onPublished?: (message: any) => void;
}

const DEFAULT_TEMPLATES: Record<StructuredCardType, StructuredCodePayload> = {
  assignment: {
    type: 'assignment',
    title: 'Lab Assignment',
    subject: 'Web Development',
    description: 'Complete the following practical tasks.',
    instructions: ['Create a responsive login page.', 'Implement form validation.'],
    deadline: '',
    marks: 20,
    attachments: [],
  },
  announcement: {
    type: 'announcement',
    heading: 'Important Update',
    body: 'Please review the details below.',
    category: 'General',
    priority: 'normal',
    attachments: [],
  },
  instructions: {
    type: 'instructions',
    title: 'Setup Guide',
    description: 'Follow each step in order.',
    steps: ['Step 1', 'Step 2'],
    notes: [],
    attachments: [],
  },
  event_notice: {
    type: 'event_notice',
    eventName: 'Community Meetup',
    description: 'Join us for the upcoming session.',
    date: '2026-12-15',
    time: '14:00',
    venue: 'Main Hall',
    attachments: [],
  },
  study_material: {
    type: 'study_material',
    title: 'Lecture Notes',
    subject: 'Computer Science',
    description: 'Summary material and reference files.',
    category: 'Notes',
    attachments: [],
  },
  information_card: {
    type: 'information_card',
    heading: 'Key Details',
    description: 'Reference summary.',
    fields: [{ label: 'Status', value: 'Active' }],
    attachments: [],
  },
};

export default function StructuredCodeAuthorModal({
  chatId,
  onClose,
  onPublished,
}: StructuredCodeAuthorModalProps) {
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const [cardType, setCardType] = useState<StructuredCardType>('assignment');
  const [formState, setFormState] = useState<StructuredCodePayload>(
    DEFAULT_TEMPLATES.assignment
  );
  const [jsonText, setJsonText] = useState(() =>
    JSON.stringify(DEFAULT_TEMPLATES.assignment, null, 2)
  );
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const switchType = (nextType: StructuredCardType) => {
    setCardType(nextType);
    const tpl = { ...DEFAULT_TEMPLATES[nextType] };
    setFormState(tpl);
    setJsonText(JSON.stringify(tpl, null, 2));
    setJsonError(null);
  };

  const activePayload = useMemo(() => {
    if (mode === 'form') return formState;
    try {
      const parsed = JSON.parse(jsonText);
      setJsonError(null);
      return parsed;
    } catch (e: any) {
      return null;
    }
  }, [mode, formState, jsonText]);

  const handleJsonChange = (val: string) => {
    setJsonText(val);
    try {
      const parsed = JSON.parse(val);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setJsonError('Payload must be a JSON object');
        return;
      }
      setJsonError(null);
      setFormState(parsed);
    } catch (e: any) {
      setJsonError(e?.message || 'Invalid JSON syntax');
    }
  };

  const handlePublish = async () => {
    const payloadToSend = mode === 'form' ? formState : activePayload;
    if (!payloadToSend || jsonError) {
      showError(jsonError || 'Please provide a valid structured payload');
      return;
    }

    setPublishing(true);
    try {
      const idemKey = `struct-${chatId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await api.post(
        `/messages/chat/${chatId}/structured`,
        { payload: payloadToSend, idempotencyKey: idemKey },
        { headers: { 'Idempotency-Key': idemKey } }
      );
      showSuccess('Structured message published');
      onPublished?.(res.data?.data?.message);
      onClose();
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Failed to publish structured message');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="bg-[#12121b] border border-white/15 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden text-white shadow-2xl">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[#ff1493] font-bold">
              Admin Authoring
            </p>
            <h2 className="text-base font-bold text-white">Structured Code Message</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMode('form');
                setJsonError(null);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                mode === 'form' ? 'bg-[#ff1493] text-white' : 'bg-white/10 text-white/70'
              }`}
            >
              <LayoutTemplate size={13} />
              <span>Form</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setJsonText(JSON.stringify(formState, null, 2));
                setMode('json');
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                mode === 'json' ? 'bg-[#ff1493] text-white' : 'bg-white/10 text-white/70'
              }`}
            >
              <FileJson size={13} />
              <span>JSON</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-full hover:bg-white/10 text-white/70"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {mode === 'form' ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-white/70 mb-1">
                  Card Type
                </label>
                <select
                  value={cardType}
                  onChange={(e) => switchType(e.target.value as StructuredCardType)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none"
                >
                  <option value="assignment" className="bg-[#12121b]">Assignment</option>
                  <option value="announcement" className="bg-[#12121b]">Announcement</option>
                  <option value="instructions" className="bg-[#12121b]">Instructions</option>
                  <option value="event_notice" className="bg-[#12121b]">Event Notice</option>
                  <option value="study_material" className="bg-[#12121b]">Study Material</option>
                  <option value="information_card" className="bg-[#12121b]">Information Card</option>
                </select>
              </div>

              {(cardType === 'assignment' || cardType === 'instructions' || cardType === 'study_material') && (
                <div>
                  <label className="block text-xs font-semibold text-white/70 mb-1">Title</label>
                  <input
                    type="text"
                    value={formState.title || ''}
                    onChange={(e) => setFormState({ ...formState, title: e.target.value })}
                    className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none"
                  />
                </div>
              )}

              {(cardType === 'announcement' || cardType === 'information_card') && (
                <div>
                  <label className="block text-xs font-semibold text-white/70 mb-1">Heading</label>
                  <input
                    type="text"
                    value={formState.heading || ''}
                    onChange={(e) => setFormState({ ...formState, heading: e.target.value })}
                    className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none"
                  />
                </div>
              )}

              {cardType === 'event_notice' && (
                <div>
                  <label className="block text-xs font-semibold text-white/70 mb-1">Event Name</label>
                  <input
                    type="text"
                    value={formState.eventName || ''}
                    onChange={(e) => setFormState({ ...formState, eventName: e.target.value })}
                    className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none"
                  />
                </div>
              )}

              {(cardType === 'assignment' || cardType === 'study_material') && (
                <div>
                  <label className="block text-xs font-semibold text-white/70 mb-1">Subject</label>
                  <input
                    type="text"
                    value={formState.subject || ''}
                    onChange={(e) => setFormState({ ...formState, subject: e.target.value })}
                    className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-white/70 mb-1">
                  {cardType === 'announcement' ? 'Announcement Body' : 'Description'}
                </label>
                <textarea
                  rows={3}
                  value={(cardType === 'announcement' ? formState.body : formState.description) || ''}
                  onChange={(e) =>
                    cardType === 'announcement'
                      ? setFormState({ ...formState, body: e.target.value })
                      : setFormState({ ...formState, description: e.target.value })
                  }
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none resize-none"
                />
              </div>

              {cardType === 'assignment' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-white/70 mb-1">Marks</label>
                    <input
                      type="number"
                      value={formState.marks ?? ''}
                      onChange={(e) =>
                        setFormState({
                          ...formState,
                          marks: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-white/70 mb-1">Deadline</label>
                    <input
                      type="datetime-local"
                      value={formState.deadline || ''}
                      onChange={(e) => setFormState({ ...formState, deadline: e.target.value })}
                      className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none"
                    />
                  </div>
                </div>
              )}

              {(cardType === 'assignment' || cardType === 'instructions') && (
                <div>
                  <label className="block text-xs font-semibold text-white/70 mb-1">
                    {cardType === 'assignment' ? 'Instructions (one per line)' : 'Steps (one per line)'}
                  </label>
                  <textarea
                    rows={3}
                    value={((cardType === 'assignment' ? formState.instructions : formState.steps) || []).join('\n')}
                    onChange={(e) => {
                      const items = e.target.value.split('\n');
                      setFormState(
                        cardType === 'assignment'
                          ? { ...formState, instructions: items }
                          : { ...formState, steps: items }
                      );
                    }}
                    className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm text-white outline-none"
                  />
                </div>
              )}

              {cardType === 'event_notice' && (
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="Date"
                    value={formState.date || ''}
                    onChange={(e) => setFormState({ ...formState, date: e.target.value })}
                    className="rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-xs text-white outline-none"
                  />
                  <input
                    type="text"
                    placeholder="Time"
                    value={formState.time || ''}
                    onChange={(e) => setFormState({ ...formState, time: e.target.value })}
                    className="rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-xs text-white outline-none"
                  />
                  <input
                    type="text"
                    placeholder="Venue"
                    value={formState.venue || ''}
                    onChange={(e) => setFormState({ ...formState, venue: e.target.value })}
                    className="rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <textarea
                rows={10}
                value={jsonText}
                onChange={(e) => handleJsonChange(e.target.value)}
                className="w-full font-mono text-xs rounded-xl bg-[#0a0a10] border border-white/15 p-3 text-pink-100 outline-none"
              />
              {jsonError && (
                <div className="flex items-center gap-1.5 text-xs text-rose-400">
                  <AlertCircle size={14} />
                  <span>{jsonError}</span>
                </div>
              )}
            </div>
          )}

          {/* Live Recipient Preview */}
          <div className="space-y-2 pt-2 border-t border-white/10">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white/60">
              <Eye size={13} className="text-[#ff1493]" />
              <span>Recipient Card Preview (recipients never see raw JSON)</span>
            </div>
            <StructuredCodeMessageCard rawPayload={activePayload} />
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-white/10 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={publishing || !!jsonError}
            onClick={() => void handlePublish()}
            className="px-4 py-2 rounded-xl bg-[#ff1493] hover:opacity-90 disabled:opacity-50 text-xs font-bold text-white inline-flex items-center gap-1.5"
          >
            <Send size={13} />
            <span>{publishing ? 'Publishing…' : 'Publish Card'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
