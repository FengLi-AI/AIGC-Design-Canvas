import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { PaintBrush, Eraser, ArrowCounterClockwise, Trash, X, Check } from '@phosphor-icons/react';
import type { Asset } from '../types';
import { api } from '../api';

interface Props {
  baseAsset: Asset;
  projectId: string;
  onSaved: (maskAsset: Asset) => void;
  onClose: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const MaskEditorModal: React.FC<Props> = ({ baseAsset, projectId, onSaved, onClose, onToast }) => {
  const [tool, setTool] = useState<'brush' | 'eraser'>('brush');
  const [brushSize, setBrushSize] = useState(38);
  const [saving, setSaving] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPosRef = useRef<{ x: number; y: number } | null>(null);
  const strokesRef = useRef<ImageData[]>([]);
  const sizeRef = useRef({ w: baseAsset.width || 1024, h: baseAsset.height || 1024 });

  const initCanvas = () => {
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas) return;
    const w = img.naturalWidth || baseAsset.width || 1024;
    const h = img.naturalHeight || baseAsset.height || 1024;
    sizeRef.current = { w, h };
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, w, h);
      strokesRef.current = [ctx.getImageData(0, 0, w, h)];
    }
  };

  useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth) initCanvas();
  }, []);

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
      scale: Math.max(scaleX, scaleY),
    };
  };

  const drawSegment = (from: { x: number; y: number }, to: { x: number; y: number }, scale: number) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize * scale;
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = 'rgba(33, 126, 232, 0.56)';
    }
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pos = getCoords(e);
    lastPosRef.current = { x: pos.x, y: pos.y };
    drawSegment(pos, { x: pos.x + 0.1, y: pos.y + 0.1 }, pos.scale);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPosRef.current) return;
    const pos = getCoords(e);
    drawSegment(lastPosRef.current, pos, pos.scale);
    lastPosRef.current = { x: pos.x, y: pos.y };
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPosRef.current = null;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      strokesRef.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (strokesRef.current.length > 25) strokesRef.current.shift();
    }
  };

  const handleUndo = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || strokesRef.current.length <= 1) return;
    strokesRef.current.pop();
    ctx.putImageData(strokesRef.current[strokesRef.current.length - 1], 0, 0);
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    strokesRef.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { w, h } = sizeRef.current;
    const src = ctx.getImageData(0, 0, w, h);
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = w;
    exportCanvas.height = h;
    const ectx = exportCanvas.getContext('2d')!;
    const out = ectx.createImageData(w, h);
    let painted = 0;
    for (let i = 0; i < src.data.length; i += 4) {
      const val = src.data[i + 3] > 16 ? 255 : 0;
      if (val === 255) painted++;
      out.data[i] = val;
      out.data[i + 1] = val;
      out.data[i + 2] = val;
      out.data[i + 3] = 255;
    }
    if (painted === 0) {
      onToast('请先用画笔涂抹需要修改的区域', 'error');
      return;
    }
    ectx.putImageData(out, 0, 0);
    setSaving(true);
    try {
      const blob = await new Promise<Blob | null>((r) => exportCanvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('遮罩导出失败');
      const file = new File([blob], `mask_${Date.now()}.png`, { type: 'image/png' });
      const uploaded = await api.uploadAsset(file, projectId, 'mask', baseAsset.id);
      onToast('局部遮罩已无损保存（PNG）', 'success');
      onSaved(uploaded);
      onClose();
    } catch (err: any) {
      onToast(err.message || '遮罩保存失败', 'error');
      setSaving(false);
    }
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
        className="w-[900px] max-w-[95vw] max-h-[92vh] bg-white dark:bg-[#1C1C20] rounded-2xl shadow-modal flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 hairline-b flex items-center justify-between">
          <div>
            <h3 className="text-[15px] font-medium text-[#141414] dark:text-[#F4F4F5]">局部涂抹遮罩</h3>
            <p className="text-xs text-[#8A8A8E] mt-0.5">涂抹需要修改的区域，未涂抹区域严格保留。导出无损 PNG 独立存储。</p>
          </div>
          <button onClick={onClose} className="w-7 h-7 rounded-full hover:bg-[#F4F4F5] dark:hover:bg-[#27272A] flex items-center justify-center text-[#71717A]">
            <X size={15} weight="bold" />
          </button>
        </div>

        <div className="px-5 py-3 hairline-b flex items-center justify-between flex-wrap gap-3 bg-[#FAFAFB] dark:bg-[#161618]">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setTool('brush')}
              className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
                tool === 'brush' ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/20 text-[#175ED9] dark:text-[#60A5FA]' : 'text-[#525252] dark:text-[#A1A1AA] hover:bg-white dark:hover:bg-[#222226]'
              }`}
            >
              <PaintBrush size={14} weight={tool === 'brush' ? 'fill' : 'regular'} /> 画笔
            </button>
            <button
              onClick={() => setTool('eraser')}
              className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
                tool === 'eraser' ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/20 text-[#175ED9] dark:text-[#60A5FA]' : 'text-[#525252] dark:text-[#A1A1AA] hover:bg-white dark:hover:bg-[#222226]'
              }`}
            >
              <Eraser size={14} weight={tool === 'eraser' ? 'fill' : 'regular'} /> 橡皮擦
            </button>
            <div className="w-px h-4 bg-black/[0.08] dark:bg-white/[0.1] mx-1" />
            <button onClick={handleUndo} className="px-2.5 py-1.5 rounded-full text-xs text-[#525252] dark:text-[#A1A1AA] hover:bg-white dark:hover:bg-[#222226] flex items-center gap-1">
              <ArrowCounterClockwise size={14} weight="regular" /> 撤销
            </button>
            <button onClick={handleClear} className="px-2.5 py-1.5 rounded-full text-xs text-[#525252] dark:text-[#A1A1AA] hover:bg-white dark:hover:bg-[#222226] flex items-center gap-1">
              <Trash size={14} weight="regular" /> 清空
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-xs text-[#71717A] dark:text-[#A1A1AA]">笔刷</span>
            <input
              type="range"
              min={8}
              max={120}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="w-32 accent-[#217EE8]"
            />
            <span className="text-xs font-mono text-[#141414] dark:text-[#F4F4F5] w-10 text-right">{brushSize}px</span>
          </div>
        </div>

        <div className="flex-1 bg-[#F1F1F3] dark:bg-[#121214] p-5 flex items-center justify-center overflow-auto min-h-[420px]">
          <div className="relative inline-block rounded-lg overflow-hidden shadow-float leading-none">
            <img
              ref={imgRef}
              src={baseAsset.url}
              alt="待涂抹原图"
              onLoad={initCanvas}
              crossOrigin="anonymous"
              className="block max-w-[74vw] max-h-[56vh] select-none pointer-events-none"
            />
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 hairline-t flex items-center justify-end gap-2.5">
          <button onClick={onClose} className="px-4 py-2 rounded-full text-xs text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#27272A]">取消</button>
          <button onClick={handleSave} disabled={saving} className="btn-cobalt px-5 py-2 rounded-full text-xs font-medium flex items-center gap-1.5">
            <Check size={14} weight="bold" /> {saving ? '保存中...' : '保存无损遮罩'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
