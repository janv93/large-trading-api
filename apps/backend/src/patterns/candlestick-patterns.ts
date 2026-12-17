import { Bar, BarCandlestickPatterns, BarPrices } from '@shared';
import Base from '../base';

export default class CandlestickPatternsController extends Base {
  constructor() {
    super();
  }

  /** Detects patterns ending at the previous bar, because a pattern is only known once its last candle has completed. */
  public stepCandlestickPatterns(bars: Bar[]): void {
    const i: number = bars.length - 2;
    if (i < 0) return;
    const patterns: BarCandlestickPatterns = {};

    this.detectSingleCandle(bars[i].prices, patterns);

    if (i >= 1) {
      this.detectTwoCandle(bars[i - 1].prices, bars[i].prices, patterns);
    }

    if (i >= 2) {
      this.detectThreeCandle(bars[i - 2].prices, bars[i - 1].prices, bars[i].prices, patterns);
    }

    if (Object.keys(patterns).length > 0) {
      bars[i].candlestickPatterns = patterns;
    }
  }

  private detectSingleCandle(p: BarPrices, patterns: BarCandlestickPatterns): void {
    const body: number = Math.abs(p.close - p.open);
    const range: number = p.high - p.low;

    if (range === 0) return;

    const upperShadow: number = p.high - Math.max(p.open, p.close);
    const lowerShadow: number = Math.min(p.open, p.close) - p.low;
    const isBullish: boolean = p.close >= p.open;
    const bodyRatio: number = body / range;

    // Doji: body <= 5% of range
    if (bodyRatio <= 0.05) {
      patterns.doji = true;
    }

    // Hammer / Hanging Man: small body at top, long lower shadow (>= 2x body), tiny upper shadow (<= 10% of range)
    if (body > 0 && lowerShadow >= 2 * body && upperShadow <= 0.1 * range) {
      if (isBullish) {
        patterns.hammer = true;
      } else {
        patterns.hangingMan = true;
      }
    }

    // Inverted Hammer / Shooting Star: small body at bottom, long upper shadow (>= 2x body), tiny lower shadow (<= 10% of range)
    if (body > 0 && upperShadow >= 2 * body && lowerShadow <= 0.1 * range) {
      if (isBullish) {
        patterns.invertedHammer = true;
      } else {
        patterns.shootingStar = true;
      }
    }

    // Marubozu: body >= 90% of range (almost no shadows)
    if (bodyRatio >= 0.9) {
      if (isBullish) {
        patterns.bullishMarubozu = true;
      } else {
        patterns.bearishMarubozu = true;
      }
    }

    // Spinning Top: body 10–40% of range, both shadows present and roughly equal
    if (bodyRatio >= 0.1 && bodyRatio <= 0.4 && upperShadow > 0 && lowerShadow > 0) {
      const shadowRatio: number = Math.min(upperShadow, lowerShadow) / Math.max(upperShadow, lowerShadow);

      if (shadowRatio >= 0.5) {
        patterns.spinningTop = true;
      }
    }
  }

  private detectTwoCandle(prev: BarPrices, curr: BarPrices, patterns: BarCandlestickPatterns): void {
    const prevBullish: boolean = prev.close > prev.open;
    const prevBearish: boolean = prev.close < prev.open;
    const currBullish: boolean = curr.close > curr.open;
    const currBearish: boolean = curr.close < curr.open;
    const prevBody: number = Math.abs(prev.close - prev.open);
    const currBody: number = Math.abs(curr.close - curr.open);

    // Bullish Engulfing: prev bearish, curr bullish body fully engulfs prev body
    if (prevBearish && currBullish && curr.open < prev.close && curr.close > prev.open) {
      patterns.bullishEngulfing = true;
    }

    // Bearish Engulfing: prev bullish, curr bearish body fully engulfs prev body
    if (prevBullish && currBearish && curr.open > prev.close && curr.close < prev.open) {
      patterns.bearishEngulfing = true;
    }

    // Bullish Harami: prev bearish large, curr small bullish body contained inside prev body
    if (prevBearish && currBullish && prevBody > 0 && currBody < prevBody * 0.5 && curr.open > prev.close && curr.close < prev.open) {
      patterns.bullishHarami = true;
    }

    // Bearish Harami: prev bullish large, curr small bearish body contained inside prev body
    if (prevBullish && currBearish && prevBody > 0 && currBody < prevBody * 0.5 && curr.open < prev.close && curr.close > prev.open) {
      patterns.bearishHarami = true;
    }

    // Piercing Line: prev bearish, curr bullish opens below prev low, closes above 50% into prev body
    if (prevBearish && currBullish && curr.open < prev.low && prevBody > 0) {
      const midpoint: number = prev.open - prevBody * 0.5;

      if (curr.close > midpoint && curr.close < prev.open) {
        patterns.piercingLine = true;
      }
    }

    // Dark Cloud Cover: prev bullish, curr bearish opens above prev high, closes below 50% into prev body
    if (prevBullish && currBearish && curr.open > prev.high && prevBody > 0) {
      const midpoint: number = prev.open + prevBody * 0.5;

      if (curr.close < midpoint && curr.close > prev.open) {
        patterns.darkCloudCover = true;
      }
    }

    // Tweezer Top: prev bullish, curr bearish, both share approximately the same high
    if (prevBullish && currBearish && prev.high > 0 && Math.abs(prev.high - curr.high) / prev.high < 0.001) {
      patterns.tweezersTop = true;
    }

    // Tweezer Bottom: prev bearish, curr bullish, both share approximately the same low
    if (prevBearish && currBullish && prev.low > 0 && Math.abs(prev.low - curr.low) / prev.low < 0.001) {
      patterns.tweezersBottom = true;
    }
  }

  private detectThreeCandle(first: BarPrices, mid: BarPrices, last: BarPrices, patterns: BarCandlestickPatterns): void {
    const firstBullish: boolean = first.close > first.open;
    const firstBearish: boolean = first.close < first.open;
    const midBullish: boolean = mid.close > mid.open;
    const midBearish: boolean = mid.close < mid.open;
    const lastBullish: boolean = last.close > last.open;
    const lastBearish: boolean = last.close < last.open;
    const firstBody: number = Math.abs(first.close - first.open);
    const midBody: number = Math.abs(mid.close - mid.open);

    // Morning Star: large bearish → small middle candle opens below first close → large bullish closes > 50% into first
    if (firstBearish && midBody < firstBody * 0.5 && lastBullish && mid.open < first.close) {
      const midpoint: number = first.open - firstBody * 0.5;

      if (last.close > midpoint) {
        patterns.morningStar = true;
      }
    }

    // Evening Star: large bullish → small middle candle opens above first close → large bearish closes < 50% into first
    if (firstBullish && midBody < firstBody * 0.5 && lastBearish && mid.open > first.close) {
      const midpoint: number = first.open + firstBody * 0.5;

      if (last.close < midpoint) {
        patterns.eveningStar = true;
      }
    }

    // Three White Soldiers: three consecutive bullish candles, each opening within prior body and closing higher
    if (
      firstBullish &&
      midBullish &&
      lastBullish &&
      mid.open > first.open &&
      mid.open < first.close &&
      mid.close > first.close &&
      last.open > mid.open &&
      last.open < mid.close &&
      last.close > mid.close
    ) {
      patterns.threeWhiteSoldiers = true;
    }

    // Three Black Crows: three consecutive bearish candles, each opening within prior body and closing lower
    if (
      firstBearish &&
      midBearish &&
      lastBearish &&
      mid.open < first.open &&
      mid.open > first.close &&
      mid.close < first.close &&
      last.open < mid.open &&
      last.open > mid.close &&
      last.close < mid.close
    ) {
      patterns.threeBlackCrows = true;
    }
  }
}
