'use client';

import type { GenUIPayload } from '@agent-stream-kit/stream-core';

import { ChartCard } from './ChartCard';
import { ActionConfirmCard } from './ActionConfirmCard';

export interface GenUIRendererProps {
  payload: GenUIPayload;
  /** Present for ActionConfirmCard once the user (or the resumed stream) decided. */
  decision?: 'approve' | 'reject';
  onDecide: (toolCallId: string, decision: 'approve' | 'reject') => void;
  disabled?: boolean;
}

/** Strongly-typed componentName → component mapping. New components plug in here. */
export function Registry({ payload, decision, onDecide, disabled }: GenUIRendererProps) {
  switch (payload.componentName) {
    case 'ChartCard':
      return <ChartCard payload={payload} />;
    case 'ActionConfirmCard':
      return (
        <ActionConfirmCard
          payload={payload}
          decision={decision}
          onDecide={onDecide}
          disabled={disabled}
        />
      );
    default: {
      const exhaustive: never = payload;
      console.warn('Unknown Generative UI component', exhaustive);
      return null;
    }
  }
}
