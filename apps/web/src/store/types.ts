import type { ActionConfirmCardProps, ChartCardProps } from './protocol';

export type MessageStatus =
  | 'idle'
  | 'connecting'
  | 'thinking'
  | 'calling_tool'
  | 'streaming'
  | 'awaiting_action'
  | 'completed'
  | 'interrupted'
  | 'error';

export type ContentBlock =
  | { id: string; type: 'thinking'; content: string; durationMs?: number }
  | {
      id: string;
      type: 'tool_call';
      toolName: string;
      args: Record<string, unknown>;
      status: 'running' | 'success' | 'failed';
      result?: unknown;
      error?: string;
      durationMs?: number;
    }
  // gen_ui 也做成判别联合：渲染器 switch 时能拿到精确的 props 类型
  | { id: string; type: 'gen_ui'; componentName: 'ChartCard'; props: ChartCardProps }
  | {
      id: string;
      type: 'gen_ui';
      componentName: 'ActionConfirmCard';
      props: ActionConfirmCardProps;
    }
  | { id: string; type: 'text'; content: string };

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  status: MessageStatus;
  blocks: ContentBlock[];
  /** 最后一条已消费事件的 eventId —— 续传时原样回传给服务端 */
  lastEventId?: string;
  errorMessage?: string;
  createdAt: number;
}

/** 是否处于「正在产出」——UI 据此决定显示光标还是操作按钮 */
export function isBusy(status: MessageStatus): boolean {
  return (
    status === 'connecting' ||
    status === 'thinking' ||
    status === 'calling_tool' ||
    status === 'streaming'
  );
}

/** 是否可以续传：已中断或失败，且手里有游标 */
export function canResumeMessage(message: AgentMessage): boolean {
  return (
    message.role === 'assistant' &&
    Boolean(message.lastEventId) &&
    (message.status === 'interrupted' || message.status === 'error')
  );
}
