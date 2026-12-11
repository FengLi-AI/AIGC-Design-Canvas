import React, { useRef, useState } from 'react';
import { ImageSquare, PaintBrush, SlidersHorizontal, CaretDown } from '@phosphor-icons/react';
import type { Asset, UiField } from '../types';

export function isFieldVisible(field: UiField, values: Record<string, any>): boolean {
  if (!field.visible_if) return true;
  return Object.entries(field.visible_if).every(([k, expected]) => {
    const actual = values[k];
    if (expected === true) return Boolean(actual);
    if (expected === false) return !actual;
    return actual === expected;
  });
}

export function isFieldRequired(field: UiField, values: Record<string, any>): boolean {
  if (field.required) return true;
  if (field.required_if) {
    return Object.entries(field.required_if).every(([k, expected]) => {
      const actual = values[k];
      if (expected === true) return Boolean(actual);
      if (expected === false) return !actual;
      return actual === expected;
    });
  }
  return false;
}

interface SidebarFieldsProps {
  fields: UiField[];
  values: Record<string, any>;
  assets: Asset[];
  onChangeValue: (key: string, val: any) => void;
  onUploadFile: (file: File, targetKey: string) => Promise<void>;
  onOpenMaskEditor: (baseAsset: Asset) => void;
}

export const DynamicSidebarFields: React.FC<SidebarFieldsProps> = ({
  fields,
  values,
  assets,
  onChangeValue,
  onUploadFile,
  onOpenMaskEditor,
}) => {
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  return (
    <div className="space-y-3.5">
      {fields.map((field) => {
        if (!isFieldVisible(field, values)) return null;
        const req = isFieldRequired(field, values);
        const val = values[field.key];

        if (field.type === 'image') {
          const asset = val ? assets.find((a) => a.id === val) : null;
          return (
            <div key={field.key} className="space-y-1">
              <input
                ref={(el) => { fileRefs.current[field.key] = el; }}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadFile(f, field.key);
                  e.target.value = '';
                }}
              />
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-medium text-[#525252] dark:text-[#A1A1AA]">
                  {field.label}
                  {req && <span className="text-[#217EE8] ml-0.5">*</span>}
                </span>
                {!req && <span className="text-[10.5px] text-[#A1A1AA] dark:text-[#71717A]">可选</span>}
              </div>

              {asset ? (
                <div className="rounded-xl overflow-hidden bg-[#F4F4F5] dark:bg-[#222226] hairline p-1">
                  <img src={asset.url} alt={field.label} className="w-full h-24 object-contain rounded-lg bg-white dark:bg-[#161618]" />
                  <div className="flex justify-between items-center pt-1 px-1 text-[10.5px] text-[#8A8A8E]">
                    <span>{asset.width}×{asset.height}</span>
                    <div className="flex items-center gap-2">
                      <button onClick={() => fileRefs.current[field.key]?.click()} className="text-[#525252] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white">
                        更换
                      </button>
                      <button
                        onClick={() => {
                          onChangeValue(field.key, null);
                          if (field.key === 'base_image_asset_id') onChangeValue('mask_image_asset_id', null);
                        }}
                        className="text-red-500 hover:underline"
                      >
                        移除
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => fileRefs.current[field.key]?.click()}
                  className="w-full py-3.5 rounded-xl border border-dashed border-black/15 dark:border-white/15 bg-[#FAFAFB] dark:bg-[#1E1E22] hover:bg-[#F4F4F5] dark:hover:bg-[#27272A] text-[11.5px] text-[#525252] dark:text-[#A1A1AA] flex flex-col items-center gap-1 transition"
                >
                  <ImageSquare size={17} weight="light" className="text-[#8A8A8E]" />
                  <span>上传{field.label}</span>
                </button>
              )}
            </div>
          );
        }

        if (field.type === 'mask') {
          const baseAsset = values.base_image_asset_id ? assets.find((a) => a.id === values.base_image_asset_id) : null;
          const maskAsset = val ? assets.find((a) => a.id === val) : null;
          return (
            <div key={field.key} className="space-y-1">
              <div className="text-[11.5px] font-medium text-[#525252] dark:text-[#A1A1AA]">
                {field.label}
                {req && <span className="text-[#217EE8] ml-0.5">*</span>}
              </div>
              <button
                onClick={() => { if (baseAsset) onOpenMaskEditor(baseAsset); }}
                disabled={!baseAsset}
                className="w-full py-2 rounded-xl bg-[#EFF6FF] dark:bg-[#217EE8]/18 text-[#175ED9] dark:text-[#60A5FA] text-[11.5px] font-medium disabled:opacity-40 flex items-center justify-center gap-1.5 transition hover:bg-[#DBEAFE]/70 dark:hover:bg-[#217EE8]/28"
              >
                <PaintBrush size={13} weight="fill" />
                {maskAsset ? '重新涂抹选区' : '打开局部涂抹画笔'}
              </button>
            </div>
          );
        }

        if (field.type === 'textarea' || field.type === 'text') {
          return (
            <div key={field.key} className="space-y-1">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-medium text-[#525252] dark:text-[#A1A1AA]">
                  {field.label}
                  {req && <span className="text-[#217EE8] ml-0.5">*</span>}
                </span>
                {!req && <span className="text-[10.5px] text-[#A1A1AA] dark:text-[#71717A]">可选</span>}
              </div>
              <textarea
                rows={3}
                value={val ?? ''}
                onChange={(e) => onChangeValue(field.key, e.target.value)}
                placeholder={`输入${field.label}...`}
                className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#1B1B1F] text-[#141414] dark:text-[#F4F4F5] placeholder:text-[#A1A1AA] dark:placeholder:text-[#71717A] hairline focus:outline-none focus:border-[#141414] dark:focus:border-[#71717A] resize-none leading-relaxed"
              />
            </div>
          );
        }

        if (field.type === 'select') {
          const opts = field.options || [];
          const labels = field.option_labels || {};
          const current = val ?? field.default ?? opts[0];
          return (
            <div key={field.key} className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-[#525252] dark:text-[#A1A1AA]">{field.label}</div>
              {opts.length <= 4 ? (
                <div className={`grid gap-1 ${opts.length === 2 ? 'grid-cols-2' : opts.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {opts.map((opt) => {
                    const active = String(current) === String(opt);
                    return (
                      <button
                        key={String(opt)}
                        onClick={() => onChangeValue(field.key, opt)}
                        className={`py-1.5 px-2 rounded-lg text-[11px] truncate transition ${
                          active
                            ? 'bg-[#141414] text-white dark:bg-[#F4F4F5] dark:text-[#141414] font-medium'
                            : 'bg-[#F6F6F7] dark:bg-[#222226] text-[#525252] dark:text-[#A1A1AA] hover:bg-[#EFEFF2] dark:hover:bg-[#2C2C32]'
                        }`}
                        title={labels[String(opt)] || String(opt)}
                      >
                        {labels[String(opt)] || String(opt)}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <select
                  value={String(current)}
                  onChange={(e) => onChangeValue(field.key, e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#141414]"
                >
                  {opts.map((opt) => (
                    <option key={String(opt)} value={String(opt)}>
                      {labels[String(opt)] || String(opt)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          );
        }

        if (field.type === 'slider') {
          const current = val ?? field.default ?? field.min ?? 0.5;
          return (
            <div key={field.key} className="space-y-1">
              <div className="flex justify-between text-[11.5px]">
                <span className="font-medium text-[#525252] dark:text-[#A1A1AA]">{field.label}</span>
                <span className="font-mono text-[#141414] dark:text-[#F4F4F5]">{current}</span>
              </div>
              <input
                type="range"
                min={field.min ?? 0}
                max={field.max ?? 1}
                step={field.step ?? 0.05}
                value={current}
                onChange={(e) => onChangeValue(field.key, Number(e.target.value))}
                className="w-full accent-[#141414] dark:accent-[#F4F4F5]"
              />
            </div>
          );
        }

        if (field.type === 'number') {
          const min = field.min ?? 1;
          const max = field.max ?? 4;
          const current = Number(val ?? field.default ?? min);
          const nums: number[] = [];
          for (let n = min; n <= max && nums.length < 6; n += field.step ?? 1) nums.push(n);
          return (
            <div key={field.key} className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-[#525252] dark:text-[#A1A1AA]">{field.label}</div>
              <div className="flex gap-1">
                {nums.map((n) => (
                  <button
                    key={n}
                    onClick={() => onChangeValue(field.key, n)}
                    className={`flex-1 py-1 rounded-lg text-[11px] transition ${
                      current === n
                        ? 'bg-[#141414] text-white dark:bg-[#F4F4F5] dark:text-[#141414] font-medium'
                        : 'bg-[#F6F6F7] dark:bg-[#222226] text-[#525252] dark:text-[#A1A1AA]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          );
        }

        return null;
      })}
    </div>
  );
};

interface InlinePillsProps {
  fields: UiField[];
  values: Record<string, any>;
  assets: Asset[];
  onChangeValue: (key: string, val: any) => void;
  onOpenMaskEditor: (baseAsset: Asset) => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const DynamicInlinePills: React.FC<InlinePillsProps> = ({
  fields,
  values,
  assets,
  onChangeValue,
  onOpenMaskEditor,
  onToast,
}) => {
  const [openKey, setOpenKey] = useState<string | null>(null);

  return (
    <>
      {fields.map((field) => {
        if (!isFieldVisible(field, values)) return null;
        if (field.type === 'image' || field.type === 'textarea' || field.type === 'text') return null;

        if (field.type === 'mask') {
          const baseAsset = values.base_image_asset_id ? assets.find((a) => a.id === values.base_image_asset_id) : null;
          const maskAsset = values[field.key] ? assets.find((a) => a.id === values[field.key]) : null;
          return (
            <button
              key={field.key}
              onClick={() => {
                if (baseAsset) onOpenMaskEditor(baseAsset);
                else onToast('请先点击左侧 + 上传原图', 'error');
              }}
              className="px-2.5 py-1 rounded-full bg-[#EFF6FF] dark:bg-[#217EE8]/18 text-[#175ED9] dark:text-[#60A5FA] text-[11.5px] font-medium flex items-center gap-1"
            >
              <PaintBrush size={12} weight="fill" /> {maskAsset ? '已涂抹选区' : '局部涂抹'}
            </button>
          );
        }

        if (field.type === 'select') {
          const opts = field.options || [];
          const labels = field.option_labels || {};
          const cur = values[field.key] ?? field.default ?? opts[0];
          const curLabel = labels[String(cur)] || String(cur);
          return (
            <div key={field.key} className="relative">
              <button
                onClick={() => setOpenKey(openKey === field.key ? null : field.key)}
                className="px-2.5 py-1 rounded-full bg-white dark:bg-[#222226] hairline text-[11.5px] text-[#525252] dark:text-[#D4D4D8] hover:text-[#141414] dark:hover:text-white flex items-center gap-1"
              >
                <span>{curLabel}</span>
                <CaretDown size={10} className="text-[#A1A1AA]" />
              </button>
              {openKey === field.key && (
                <div className="absolute bottom-full left-0 mb-2 min-w-[120px] bg-white dark:bg-[#1C1C20] rounded-xl shadow-float p-1 z-40 flex flex-col">
                  {opts.map((opt) => (
                    <button
                      key={String(opt)}
                      onClick={() => {
                        onChangeValue(field.key, opt);
                        setOpenKey(null);
                      }}
                      className={`pop-item ${String(cur) === String(opt) ? 'font-semibold text-[#175ED9] dark:text-[#60A5FA]' : ''}`}
                    >
                      {labels[String(opt)] || String(opt)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        }

        if (field.type === 'slider') {
          const cur = values[field.key] ?? field.default ?? field.min ?? 0.5;
          return (
            <div key={field.key} className="relative">
              <button
                onClick={() => setOpenKey(openKey === field.key ? null : field.key)}
                className="px-2.5 py-1 rounded-full bg-white dark:bg-[#222226] hairline text-[11.5px] text-[#525252] dark:text-[#D4D4D8] hover:text-[#141414] dark:hover:text-white flex items-center gap-1"
              >
                <SlidersHorizontal size={12} /> {field.label} {cur}
              </button>
              {openKey === field.key && (
                <div className="absolute bottom-full left-0 mb-2 w-48 p-3 rounded-2xl bg-white dark:bg-[#1C1C20] shadow-float z-40">
                  <div className="flex justify-between text-[11px] mb-1.5">
                    <span className="text-[#71717A] dark:text-[#A1A1AA]">{field.label}</span>
                    <span className="font-mono text-[#141414] dark:text-[#F4F4F5]">{cur}</span>
                  </div>
                  <input
                    type="range"
                    min={field.min ?? 0}
                    max={field.max ?? 1}
                    step={field.step ?? 0.05}
                    value={cur}
                    onChange={(e) => onChangeValue(field.key, Number(e.target.value))}
                    className="w-full accent-[#141414] dark:accent-[#F4F4F5]"
                  />
                </div>
              )}
            </div>
          );
        }

        if (field.type === 'number') {
          const min = field.min ?? 1;
          const max = field.max ?? 4;
          const cur = Number(values[field.key] ?? field.default ?? min);
          const nums: number[] = [];
          for (let n = min; n <= max && nums.length < 6; n += field.step ?? 1) nums.push(n);
          return (
            <div key={field.key} className="relative">
              <button
                onClick={() => setOpenKey(openKey === field.key ? null : field.key)}
                className="px-2.5 py-1 rounded-full bg-white dark:bg-[#222226] hairline text-[11.5px] text-[#525252] dark:text-[#D4D4D8] hover:text-[#141414] dark:hover:text-white"
              >
                {cur} 张
              </button>
              {openKey === field.key && (
                <div className="absolute bottom-full left-0 mb-2 min-w-[96px] bg-white dark:bg-[#1C1C20] rounded-xl shadow-float p-1 z-40 flex flex-col">
                  {nums.map((n) => (
                    <button
                      key={n}
                      onClick={() => {
                        onChangeValue(field.key, n);
                        setOpenKey(null);
                      }}
                      className={`pop-item ${cur === n ? 'font-semibold text-[#175ED9] dark:text-[#60A5FA]' : ''}`}
                    >
                      生成 {n} 张
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        }

        return null;
      })}
    </>
  );
};
