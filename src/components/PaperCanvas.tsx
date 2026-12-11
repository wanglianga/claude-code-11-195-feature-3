import { useEffect, useRef } from 'react';
import { OPTION_CENTERS, OPTION_LABELS, SEAM_ROWS, questionTop } from '../evidence/geometry';
import type { PaperView } from '../evidence/usePaperView';

interface Props {
  view: PaperView | null;
  status: 'loading' | 'ready' | 'error';
}

/**
 * 证据画布：只做“按条带拼绘 + 标注”，不修改任何像素内容。
 * data-paper 仅在当前请求的纸面绘制完成后写入，自动化验收据此核对纸面归属。
 */
export function PaperCanvas({ view, status }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    delete canvas.dataset.paper;

    if (!view || status !== 'ready') return;

    for (const part of view.parts) {
      ctx.drawImage(
        part.bitmap,
        0,
        part.sourceY,
        view.width,
        part.height,
        0,
        part.destY,
        view.width,
        part.height,
      );
    }

    // 跨接边题：在两半的实际接缝处画一条标注线，提示该题由两条扫描带拼成。
    if (view.seam) {
      const seamRow = SEAM_ROWS.find((row) => {
        const top = questionTop(view.target.question);
        return row > top && row < top + view.height;
      });
      if (seamRow !== undefined) {
        const y = seamRow - questionTop(view.target.question) + 0.5;
        ctx.save();
        ctx.strokeStyle = '#b3261e';
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(view.width, y);
        ctx.stroke();
        ctx.restore();
      }
    }

    canvas.dataset.paper = `${view.target.card}/${view.target.revision}/q${view.target.question}`;
    canvas.dataset.requestId = String(view.requestId);
  }, [view, status]);

  return (
    <figure className="paper-frame">
      <div className="paper-head">
        <span className="paper-title">
          {view ? `${view.target.card} 卡 · ${view.target.revision} · 第 ${view.target.question} 题纸面` : '纸面调取中'}
        </span>
        {view?.seam && <span className="badge badge-seam">跨扫描带接边题</span>}
        {view && (
          <span className="badge badge-source" data-testid="evidence-sources">
            证据：{view.sources.join('、')}
          </span>
        )}
      </div>
      <div className="canvas-wrap" data-status={status}>
        <canvas
          ref={canvasRef}
          id="paper"
          width={560}
          height={44}
          aria-label="本题扫描纸面，含题号、四个涂点位置与涂圈上下边缘"
        />
        {status !== 'ready' && (
          <div className="canvas-placeholder" aria-live="polite">
            {status === 'error' ? '纸面不可用，请检查证据文件后重试' : '正在调取当前纸面，旧纸面已锁定…'}
          </div>
        )}
      </div>
      <figcaption className="paper-legend">
        {OPTION_LABELS.map((label, i) => (
          <span key={label} className="legend-item">
            <i className="legend-tick" style={{ left: `${(OPTION_CENTERS[i] / 560) * 100}%` }} />
            位置 {label}（x={OPTION_CENTERS[i]}）
          </span>
        ))}
        <span className="legend-note">图面保留当题题号、四个位置及涂圈上下边缘的原始像素</span>
      </figcaption>
    </figure>
  );
}
