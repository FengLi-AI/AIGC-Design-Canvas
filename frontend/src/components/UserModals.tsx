import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { X, Check, Clock, PaperPlaneTilt } from '@phosphor-icons/react';

export interface TemplateRequestRecord {
  id: string;
  title: string;
  scenario: string;
  status: '评审中' | '排期中' | '已上线';
  createdAt: string;
}

const INITIAL_REQUESTS: TemplateRequestRecord[] = [
  { id: 'req_1', title: '商场中庭吊旗与地贴延展套件', scenario: '平面方向 · 美陈物料', status: '排期中', createdAt: '2026-12-08' },
  { id: 'req_2', title: '博物馆 4000K 轨道射灯氛围重塑', scenario: '空间方向 · 效果精修', status: '评审中', createdAt: '2026-12-09' },
];

export const TemplateRequestModal: React.FC<{ onClose: () => void; onToast: (msg: string) => void }> = ({ onClose, onToast }) => {
  const [records, setRecords] = useState<TemplateRequestRecord[]>(INITIAL_REQUESTS);
  const [title, setTitle] = useState('');
  const [scenario, setScenario] = useState('空间方向 · 空间概念');

  const handleSubmit = () => {
    if (!title.trim()) return;
    const item: TemplateRequestRecord = {
      id: `req_${Date.now()}`,
      title: title.trim(),
      scenario,
      status: '评审中',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    setRecords((prev) => [item, ...prev]);
    setTitle('');
    onToast('已提交新模板申请，设计总监将在模板管理中评审');
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 dark:bg-black/60 backdrop-blur-[4px] p-6"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        className="w-[520px] max-w-[94vw] bg-white dark:bg-[#1C1C20] rounded-2xl shadow-modal overflow-hidden"
      >
        <div className="px-5 py-4 hairline-b flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-[#141414] dark:text-[#F4F4F5]">模板申请记录</h3>
          <button onClick={onClose} className="w-7 h-7 rounded-full hover:bg-[#F4F4F5] dark:hover:bg-[#27272A] flex items-center justify-center text-[#71717A]">
            <X size={15} weight="bold" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div className="p-3.5 rounded-2xl bg-[#F6F6F7] dark:bg-[#222226] space-y-2.5">
            <div className="text-xs font-medium text-[#141414] dark:text-[#F4F4F5]">申请新增业务模板</div>
            <div className="grid grid-cols-[1fr_140px] gap-2">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
                placeholder="如：文旅导视牌立面效果图生成"
                className="px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
              />
              <select
                value={scenario}
                onChange={(e) => setScenario(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-xl bg-white dark:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none"
              >
                <option>空间方向 · 空间概念</option>
                <option>空间方向 · 效果精修</option>
                <option>平面方向 · 排版素材</option>
                <option>平面方向 · 美陈物料</option>
              </select>
            </div>
            <div className="flex justify-end">
              <button
                onClick={handleSubmit}
                disabled={!title.trim()}
                className="px-4 py-1.5 rounded-full bg-[#141414] dark:bg-[#F4F4F5] text-white dark:text-[#141414] text-xs font-medium hover:opacity-90 disabled:opacity-35 flex items-center gap-1.5"
              >
                <PaperPlaneTilt size={13} /> 提交申请
              </button>
            </div>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {records.map((r) => (
              <div key={r.id} className="px-3.5 py-3 rounded-xl hairline flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#141414] dark:text-[#F4F4F5] truncate">{r.title}</div>
                  <div className="text-[11px] text-[#8A8A8E] mt-0.5">{r.scenario} · {r.createdAt}</div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-[#F6F6F7] dark:bg-[#242428] text-[#525252] dark:text-[#A1A1AA] flex items-center gap-1 flex-shrink-0">
                  <Clock size={11} /> {r.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

export const FeedbackModal: React.FC<{ onClose: () => void; onToast: (msg: string) => void }> = ({ onClose, onToast }) => {
  const [content, setContent] = useState('');
  const [category, setCategory] = useState('出图效果优化');

  const handleSend = () => {
    if (!content.trim()) return;
    onToast('感谢反馈！已记录至内部迭代需求池');
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 dark:bg-black/60 backdrop-blur-[4px] p-6"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        className="w-[460px] max-w-[94vw] bg-white dark:bg-[#1C1C20] rounded-2xl shadow-modal overflow-hidden"
      >
        <div className="px-5 py-4 hairline-b flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-[#141414] dark:text-[#F4F4F5]">使用反馈与建议</h3>
          <button onClick={onClose} className="w-7 h-7 rounded-full hover:bg-[#F4F4F5] dark:hover:bg-[#27272A] flex items-center justify-center text-[#71717A]">
            <X size={15} weight="bold" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {['出图效果优化', '画布交互建议', '新模型接入', 'Bug 反馈'].map((c) => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                className={`px-3 py-1 rounded-full text-xs transition ${
                  category === c
                    ? 'bg-[#141414] text-white dark:bg-[#F4F4F5] dark:text-[#141414] font-medium'
                    : 'bg-[#F6F6F7] dark:bg-[#222226] text-[#525252] dark:text-[#A1A1AA] hover:bg-[#EFEFF2] dark:hover:bg-[#2A2A30]'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
          <textarea
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="请描述你在工作中使用时遇到的问题或希望新增的能力..."
            className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8] resize-none"
          />
        </div>
        <div className="px-5 py-3.5 hairline-t flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-1.5 rounded-full text-xs text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#27272A]">取消</button>
          <button
            onClick={handleSend}
            disabled={!content.trim()}
            className="px-4 py-1.5 rounded-full bg-[#141414] dark:bg-[#F4F4F5] text-white dark:text-[#141414] text-xs font-medium hover:opacity-90 disabled:opacity-35 flex items-center gap-1"
          >
            <Check size={13} weight="bold" /> 提交反馈
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
