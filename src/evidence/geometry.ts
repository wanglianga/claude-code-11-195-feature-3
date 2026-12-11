// 答题卡纸面几何：全部坐标以整张扫描纸的左上角为原点，行号从 0 开始。
// 这些常量与样本扫描图一一对应（见 fixture README：接边在第 198、374、550 行）。

export const SHEET_WIDTH = 560;
export const QUESTION_ROW = 44;
export const QUESTION_COUNT = 16;
export const SHEET_HEIGHT = QUESTION_ROW * QUESTION_COUNT; // 704

// 四条扫描带在整纸中的行边界（含头不含尾）。
export const BAND_BOUNDS = [0, 198, 374, 550, 704] as const;
export const BAND_COUNT = 4;

// 接边行与跨接边题：第 5、9、13 题的上半、下半分属相邻两条扫描带。
export const SEAM_ROWS = [198, 374, 550] as const;
export const SEAM_QUESTIONS = [5, 9, 13] as const;

// 四个涂圈圆心在整纸中的列坐标（由样本图测得，供图例与核对使用）。
export const OPTION_CENTERS = [134, 230, 326, 422] as const;
export const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

export function questionTop(question: number): number {
  return (question - 1) * QUESTION_ROW;
}

/** 返回该题行区间所覆盖的扫描带序号，跨接边题会得到两个相邻带。 */
export function bandsForQuestion(question: number): number[] {
  const y0 = questionTop(question);
  const y1 = y0 + QUESTION_ROW;
  const bands: number[] = [];
  for (let band = 0; band < BAND_COUNT; band += 1) {
    const top = BAND_BOUNDS[band];
    const bottom = BAND_BOUNDS[band + 1];
    if (y1 > top && y0 < bottom) bands.push(band);
  }
  return bands;
}

export function isSeamQuestion(question: number): boolean {
  return (SEAM_QUESTIONS as readonly number[]).includes(question);
}
