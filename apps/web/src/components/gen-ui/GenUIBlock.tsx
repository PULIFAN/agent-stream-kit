'use client';

import type { ContentBlock } from '@/store/types';

import { ActionConfirmCard, type ActionConfirmCardCallbacks } from './ActionConfirmCard';
import { ChartCard } from './ChartCard';

export type GenUIBlock = Extract<ContentBlock, { type: 'gen_ui' }>;

/**
 * Gen-UI 分发器。
 * `componentName` 是编译期封闭枚举，switch 一旦漏掉某个分支 TS 会直接报错 ——
 * 后端新增组件时，这里必须先补上渲染器，否则类型检查过不去。
 */
export function GenUIRenderer({
  block,
  onConfirm,
  onCancel,
}: ActionConfirmCardCallbacks & { block: GenUIBlock }) {
  switch (block.componentName) {
    case 'ChartCard':
      return <ChartCard props={block.props} />;

    case 'ActionConfirmCard':
      return <ActionConfirmCard props={block.props} onConfirm={onConfirm} onCancel={onCancel} />;

    default: {
      const exhaustive: never = block;
      return (
        <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50 p-3 text-xs text-amber-700">
          未知组件：{JSON.stringify(exhaustive)}
        </div>
      );
    }
  }
}
