'use client';

/**
 * Virtualized message list with an intelligent scroll lock.
 *
 * Auto-sticks to the bottom while streaming ONLY when the user is already
 * within 48px of the bottom; the moment they scroll up to read history the
 * position is locked and a "jump to latest" button appears.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { AgentMessage } from '@agent-stream-kit/stream-core';
import { VList, type VListHandle } from 'virtua';

import { ChatMessage } from './ChatMessage';

const STICK_THRESHOLD_PX = 48;

export interface MessageListProps {
  messages: AgentMessage[];
  /** Streams append content continuously; drives the auto-stick effect. */
  streamTick: number;
  onDecide: (messageId: string, toolCallId: string, decision: 'approve' | 'reject') => void;
}

export function MessageList({ messages, streamTick, onDecide }: MessageListProps) {
  const handle = useRef<VListHandle>(null);
  const stickRef = useRef(true);
  const [stuck, setStuck] = useState(true);

  const onScroll = useCallback(() => {
    const handleInstance = handle.current;
    if (!handleInstance) return;
    const distance = handleInstance.scrollSize - handleInstance.scrollOffset - handleInstance.viewportSize;
    const nearBottom = distance < STICK_THRESHOLD_PX;
    stickRef.current = nearBottom;
    setStuck(nearBottom);
  }, []);

  useEffect(() => {
    if (!stickRef.current) return;
    const last = messages.length - 1;
    if (last >= 0) handle.current?.scrollToIndex(last, { align: 'end' });
  }, [messages, streamTick]);

  const jumpToLatest = useCallback(() => {
    stickRef.current = true;
    setStuck(true);
    handle.current?.scrollToIndex(messages.length - 1, { align: 'end' });
  }, [messages.length]);

  if (messages.length === 0) return null;

  return (
    <div className="relative min-h-0 flex-1">
      <VList
        ref={handle}
        onScroll={onScroll}
        className="h-full"
        style={{ height: '100%' }}
        overscan={6}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
          {messages.map((message) => (
            <ChatMessage key={message.id} message={message} onDecide={onDecide} />
          ))}
        </div>
      </VList>

      {!stuck ? (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-ink-900/85 px-4 py-2 text-[12px] font-medium text-white shadow-lg backdrop-blur transition hover:bg-ink-900"
        >
          ↓ Jump to latest
        </button>
      ) : null}
    </div>
  );
}
