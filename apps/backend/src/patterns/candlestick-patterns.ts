import { BarCandlestickPatterns, BarPrices, Bars } from '@shared';
import Base from '../base';

export default class CandlestickPatternsController extends Base {
  constructor() {
    super();
  }

  /** Detects patterns ending at the previous bar, because a pattern is only known once its last candle has completed. */
  public stepCandlestickPatterns(bars: Bars): void {
    const i: number = bars.index - 1;
    if (i < 0) return;
    const patterns: BarCandlestickPatterns = {};
    const prices: BarPrices = bars.getPrices(i);

    this.detectSingleCandle(prices, patterns);

    if (i >= 1) {
      this.detectTwoCandle(bars.getPrices(i - 1), prices, patterns);
    }

    if (i >= 2) {
      this.detectThreeCandle(bars.getPrices(i - 2), bars.getPrices(i - 1), prices, patterns);
    }

    if (Object.keys(patterns).length > 0) {
      bars.candlestickPatterns.set(i, patterns);
    }
  }

  private detectSingleCandle(prices: BarPrices, patterns: BarCandlestickPatterns): void {
    const body: number = Math.abs(prices.close - prices.open);
    const range: number = prices.high - prices.low;

    if (range === 0) return;

    const upperShadow: number = prices.high - Math.max(prices.open, prices.close);
    const lowerShadow: number = Math.min(prices.open, prices.close) - prices.low;
    const isBullish: boolean = prices.close >= prices.open;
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

  private detectTwoCandle(previousPrices: BarPrices, currentPrices: BarPrices, patterns: BarCandlestickPatterns): void {
    const isPreviousBullish: boolean = previousPrices.close > previousPrices.open;
    const isPreviousBearish: boolean = previousPrices.close < previousPrices.open;
    const isCurrentBullish: boolean = currentPrices.close > currentPrices.open;
    const isCurrentBearish: boolean = currentPrices.close < currentPrices.open;
    const previousBody: number = Math.abs(previousPrices.close - previousPrices.open);
    const currentBody: number = Math.abs(currentPrices.close - currentPrices.open);

    // Bullish Engulfing: prev bearish, curr bullish body fully engulfs prev body
    if (isPreviousBearish && isCurrentBullish && currentPrices.open < previousPrices.close && currentPrices.close > previousPrices.open) {
      patterns.bullishEngulfing = true;
    }

    // Bearish Engulfing: prev bullish, curr bearish body fully engulfs prev body
    if (isPreviousBullish && isCurrentBearish && currentPrices.open > previousPrices.close && currentPrices.close < previousPrices.open) {
      patterns.bearishEngulfing = true;
    }

    // Bullish Harami: prev bearish large, curr small bullish body contained inside prev body
    if (
      isPreviousBearish &&
      isCurrentBullish &&
      currentBody < previousBody * 0.5 &&
      currentPrices.open > previousPrices.close &&
      currentPrices.close < previousPrices.open
    ) {
      patterns.bullishHarami = true;
    }

    // Bearish Harami: prev bullish large, curr small bearish body contained inside prev body
    if (
      isPreviousBullish &&
      isCurrentBearish &&
      currentBody < previousBody * 0.5 &&
      currentPrices.open < previousPrices.close &&
      currentPrices.close > previousPrices.open
    ) {
      patterns.bearishHarami = true;
    }

    // Piercing Line: prev bearish, curr bullish opens below prev low, closes above 50% into prev body
    if (isPreviousBearish && isCurrentBullish && currentPrices.open < previousPrices.low) {
      const midpoint: number = previousPrices.open - previousBody * 0.5;

      if (currentPrices.close > midpoint && currentPrices.close < previousPrices.open) {
        patterns.piercingLine = true;
      }
    }

    // Dark Cloud Cover: prev bullish, curr bearish opens above prev high, closes below 50% into prev body
    if (isPreviousBullish && isCurrentBearish && currentPrices.open > previousPrices.high) {
      const midpoint: number = previousPrices.open + previousBody * 0.5;

      if (currentPrices.close < midpoint && currentPrices.close > previousPrices.open) {
        patterns.darkCloudCover = true;
      }
    }

    // Tweezer Top: prev bullish, curr bearish, both share approximately the same high
    if (
      isPreviousBullish &&
      isCurrentBearish &&
      previousPrices.high > 0 &&
      Math.abs(previousPrices.high - currentPrices.high) / previousPrices.high < 0.001
    ) {
      patterns.tweezersTop = true;
    }

    // Tweezer Bottom: prev bearish, curr bullish, both share approximately the same low
    if (
      isPreviousBearish &&
      isCurrentBullish &&
      previousPrices.low > 0 &&
      Math.abs(previousPrices.low - currentPrices.low) / previousPrices.low < 0.001
    ) {
      patterns.tweezersBottom = true;
    }
  }

  private detectThreeCandle(
    firstPrices: BarPrices,
    middlePrices: BarPrices,
    lastPrices: BarPrices,
    patterns: BarCandlestickPatterns,
  ): void {
    const isFirstBullish: boolean = firstPrices.close > firstPrices.open;
    const isFirstBearish: boolean = firstPrices.close < firstPrices.open;
    const isMiddleBullish: boolean = middlePrices.close > middlePrices.open;
    const isMiddleBearish: boolean = middlePrices.close < middlePrices.open;
    const isLastBullish: boolean = lastPrices.close > lastPrices.open;
    const isLastBearish: boolean = lastPrices.close < lastPrices.open;
    const firstBody: number = Math.abs(firstPrices.close - firstPrices.open);
    const middleBody: number = Math.abs(middlePrices.close - middlePrices.open);

    // Morning Star: large bearish → small middle candle opens below first close → large bullish closes > 50% into first
    if (isFirstBearish && middleBody < firstBody * 0.5 && isLastBullish && middlePrices.open < firstPrices.close) {
      const midpoint: number = firstPrices.open - firstBody * 0.5;

      if (lastPrices.close > midpoint) {
        patterns.morningStar = true;
      }
    }

    // Evening Star: large bullish → small middle candle opens above first close → large bearish closes < 50% into first
    if (isFirstBullish && middleBody < firstBody * 0.5 && isLastBearish && middlePrices.open > firstPrices.close) {
      const midpoint: number = firstPrices.open + firstBody * 0.5;

      if (lastPrices.close < midpoint) {
        patterns.eveningStar = true;
      }
    }

    // Three White Soldiers: three consecutive bullish candles, each opening within prior body and closing higher
    if (
      isFirstBullish &&
      isMiddleBullish &&
      isLastBullish &&
      middlePrices.open > firstPrices.open &&
      middlePrices.open < firstPrices.close &&
      middlePrices.close > firstPrices.close &&
      lastPrices.open > middlePrices.open &&
      lastPrices.open < middlePrices.close &&
      lastPrices.close > middlePrices.close
    ) {
      patterns.threeWhiteSoldiers = true;
    }

    // Three Black Crows: three consecutive bearish candles, each opening within prior body and closing lower
    if (
      isFirstBearish &&
      isMiddleBearish &&
      isLastBearish &&
      middlePrices.open < firstPrices.open &&
      middlePrices.open > firstPrices.close &&
      middlePrices.close < firstPrices.close &&
      lastPrices.open < middlePrices.open &&
      lastPrices.open > middlePrices.close &&
      lastPrices.close < middlePrices.close
    ) {
      patterns.threeBlackCrows = true;
    }
  }
}
