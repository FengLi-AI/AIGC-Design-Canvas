import React, { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Star, DownloadSimple, ArrowsLeftRight } from '@phosphor-icons/react';
import type { Asset, Task, Template } from '../types';

interface Props {
  asset: Asset;
  parentAsset?: Asset | null;
  task?: Task | null;
  template?: Template | null;
  onToggleAdopt: (asset: Asset) => void;
  onClose: () => void;
}

export const CompareModal: React.FC<Props> = ({ asset, parentAsset, task, template, onToggleAdopt, onClose }) => {
  const [splitPct, setSplitPct] = useState(50);
  const draggingRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const updateSplit = (clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    setSplitPct(Math.max(2, Math.min(98, ((clientX - rect.left) / rect.width) * 100)));
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 dark:bg-black/60 backdrop-blur-[4px] p-6"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 10 }}
        transition={{ duration: 0.18 }}
        className="w-[960px] max-w-[95vw] max-h-[92vh] bg-white dark:bg-[#1C1C20] rounded-2xl shadow-modal flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 hairline-b flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <h3 className="text-[15px] font-medium text-[#141414] dark:text-[#F4F4F5]">
              {parentAsset ? '原图 vs 成图对比' : '成图详情与参数追溯'}
            </h3>
            {template && (
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#F6F6F7] dark:bg-[#242428] text-[#525252] dark:text-[#A1A1AA]">{template.name}</span>
            )}
            {asset.is_adopted && (
              <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[#EFF6FF] dark:bg-[#217EE8]/20 text-[#175ED9] dark:text-[#60A5FA]">已采用</span>
            )}
          </div>
          <button onClick={onClose} className="w-7 h-7 rounded-full hover:bg-[#F4F4F5] dark:hover:bg-[#27272A] flex items-center justify-center text-[#71717A]">
            <X size={15} weight="bold" />
          </button>
        </div>

        <div className="p-5 flex-1 overflow-y-auto flex flex-col gap-4">
          <div
            ref={stageRef}
            onPointerDown={(e) => {
              if (!parentAsset) return;
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateSplit(e.clientX);
            }}
            onPointerMove={(e) => { if (draggingRef.current) updateSplit(e.clientX); }}
            onPointerUp={() => { draggingRef.current = false; }}
            className="relative w-full h-[58vh] min-h-[340px] bg-[#F6F6F7] dark:bg-[#121214] rounded-2xl overflow-hidden select-none"
          >
            {parentAsset ? (
              <>
                <span className="absolute top-3.5 left-3.5 z-10 px-2.5 py-1 rounded-full text-xs font-medium bg-white/95 text-[#141414] shadow-pill">原图</span>
                <span className="absolute top-3.5 right-3.5 z-10 px-2.5 py-1 rounded-full text-xs font-medium bg-white/95 text-[#175ED9] shadow-pill">生成成图</span>
                <div className="absolute inset-0 flex items-center justify-center">
                  <img src={asset.url} alt="生成成图" className="max-w-full max-h-full object-contain pointer-events-none" />
                </div>
                <div className="absolute inset-0 flex items-center justify-center" style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}>
                  <img src={parentAsset.url} alt="原图" className="max-w-full max-h-full object-contain pointer-events-none" />
                </div>
                <div className="absolute top-0 bottom-0 w-0.5 bg-[#217EE8] cursor-ew-resize z-20" style={{ left: `${splitPct}%` }}>
                  <div className="btn-cobalt absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center">
                    <ArrowsLeftRight size={15} weight="bold" />
                  </div>
                </div>
              </>
            ) : (
              <div className="absolute inset-0 flex items-center justify-center">
                <img src={asset.url} alt="预览" className="max-w-full max-h-full object-contain" />
              </div>
            )}
          </div>

          <div className="bg-[#F6F6F7] dark:bg-[#222226] rounded-2xl p-4 flex items-start justify-between gap-4 flex-wrap">
            <div className="space-y-1 max-w-xl">
              <div className="text-xs font-medium text-[#71717A] dark:text-[#A1A1AA]">参数与来源追溯</div>
              <div className="text-[13.5px] text-[#141414] dark:text-[#F4F4F5]">{task?.inputs?.prompt || '（未填写画面描述或为本地原图）'}</div>
              <div className="text-xs text-[#8A8A8E] flex flex-wrap gap-3 pt-0.5">
                <span>尺寸 {asset.width} × {asset.height}</span>
                {task && <span>引擎 {task.execution_mode === 'mock' ? '演示 Mock' : task.execution_mode}</span>}
                {task?.inputs?.strength !== undefined && <span>还原度 {task.inputs.strength}</span>}
                {task?.inputs?.aspect_ratio && <span>比例 {task.inputs.aspect_ratio}</span>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onToggleAdopt(asset)}
                className={`px-3.5 py-2 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
                  asset.is_adopted
                    ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/20 text-[#175ED9] dark:text-[#60A5FA]'
                    : 'bg-white dark:bg-[#161618] shadow-pill text-[#141414] dark:text-[#F4F4F5] hover:bg-[#FAFAFA] dark:hover:bg-[#27272A]'
                }`}
              >
                <Star size={14} weight={asset.is_adopted ? 'fill' : 'regular'} className={asset.is_adopted ? 'text-[#217EE8]' : ''} />
                {asset.is_adopted ? '已采用' : '标记采用'}
              </button>
              <a
                href={asset.url}
                download={`${asset.id}.png`}
                className="btn-cobalt px-4 py-2 rounded-full text-xs font-medium flex items-center gap-1.5"
              >
                <DownloadSimple size={14} weight="bold" /> 下载原图
              </a>
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
