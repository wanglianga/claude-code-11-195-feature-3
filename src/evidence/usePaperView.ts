import { useEffect, useRef, useState } from 'react';
import {
  BAND_BOUNDS,
  QUESTION_ROW,
  SHEET_WIDTH,
  bandsForQuestion,
  isSeamQuestion,
  questionTop,
} from './geometry';
import { type LoadedStrip, loadStripUntil, prefetchStrip } from './stripStore';

export interface PaperTarget {
  card: string;
  revision: string;
  question: number;
}

export interface StripPart {
  band: number;
  bitmap: ImageBitmap;
  // 在扫描带位图内的起始行与高度
  sourceY: number;
  height: number;
  // 拼到本题 44 行视口中的目标行
  destY: number;
}

export interface PaperView {
  target: PaperTarget;
  requestId: number;
  width: number;
  height: number;
  parts: StripPart[];
  seam: boolean;
  // 本次视口实际新产生的网络字节（命中缓存为 0）
  fetchedBytes: number;
  sources: string[];
}

export type PaperStatus = 'loading' | 'ready' | 'error';

export interface PaperState {
  status: PaperStatus;
  view: PaperView | null;
  requestId: number;
  message: string;
}

/**
 * 按题号调取纸面。每次切换目标都：
 * - 立即清空旧纸面并进入 loading，杜绝“在新卡名下看到上一张纸面”；
 * - 递增请求序号并 abort 旧请求，晚到的旧响应一律丢弃；
 * - 跨接边题并行取两条带，按整纸行坐标拼回本题 44 行视口。
 */
export function usePaperView(target: PaperTarget): PaperState {
  const [state, setState] = useState<PaperState>({
    status: 'loading',
    view: null,
    requestId: 0,
    message: '等待当前纸面',
  });
  const seqRef = useRef(0);

  useEffect(() => {
    const requestId = seqRef.current + 1;
    seqRef.current = requestId;
    const controller = new AbortController();

    setState({ status: 'loading', view: null, requestId, message: '正在调取当前纸面' });

    const bandIds = bandsForQuestion(target.question);
    const y0 = questionTop(target.question);
    const y1 = y0 + QUESTION_ROW;

    Promise.all(bandIds.map((band) => loadStripUntil(target.card, target.revision, band, controller.signal)))
      .then((strips: LoadedStrip[]) => {
        if (controller.signal.aborted || seqRef.current !== requestId) return;

        const parts: StripPart[] = bandIds.map((band, i) => {
          const bandTop = BAND_BOUNDS[band];
          const bandBottom = BAND_BOUNDS[band + 1];
          const sourceY = Math.max(y0, bandTop) - bandTop;
          const destY = Math.max(y0, bandTop) - y0;
          const height = Math.min(y1, bandBottom) - Math.max(y0, bandTop);
          return { band, bitmap: strips[i].bitmap, sourceY, height, destY };
        });

        const fetchedBytes = strips.filter((s) => s.source === 'network').reduce((sum, s) => sum + s.bytes, 0);
        const sources = bandIds.map((band, i) => {
          const s = strips[i].source;
          return `带${band}·${s === 'network' ? '网络' : s === 'cache-api' ? '缓存' : '内存'}`;
        });

        setState({
          status: 'ready',
          requestId,
          message: '纸面已就绪',
          view: {
            target: { ...target },
            requestId,
            width: SHEET_WIDTH,
            height: QUESTION_ROW,
            parts,
            seam: isSeamQuestion(target.question),
            fetchedBytes,
            sources,
          },
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || seqRef.current !== requestId) return;
        setState({
          status: 'error',
          view: null,
          requestId,
          message: err instanceof DOMException && err.name === 'AbortError' ? '已切换纸面' : '纸面不可用',
        });
      });

    // 接近条带边界时预取下一带；第 1 题远离边界，冷开轮不会产生额外下载。
    const prefetchNext: Record<number, number> = { 4: 1, 8: 2, 12: 3 };
    const nextBand = prefetchNext[target.question];
    if (nextBand !== undefined) prefetchStrip(target.card, target.revision, nextBand);

    return () => controller.abort();
  }, [target.card, target.revision, target.question]);

  return state;
}
