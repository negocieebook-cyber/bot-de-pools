/**
 * Advanced Scoring Engine
 * Layer 1: Evaluates tokens/pools using 4-pillar scoring system
 * 
 * Pillar 1 - Trend (0-3 pts): Price action, higher lows, momentum
 * Pillar 2 - Volume (0-3 pts): Vol/TVL ratio, range, momentum
 * Pillar 3 - Pool Health (0-3 pts): TVL range, stability, liquidity
 * Pillar 4 - Risk (0-2 pts): Mcap, age, red flags
 * 
 * Total: 0-11 points
 * Approval: score >= 7, pilar1 >= 2, pilar2 >= 2, not tired
 */

import { PoolData } from '../types/index.js';
import {
    ScoringConfig,
    DEFAULT_SCORING_CONFIG,
    TokenScore,
    PillarScores,
    TrendData,
    VolumeData,
    PoolHealthData,
    RiskData,
    TiredCoinData,
    HistoricalData,
    HistoricalDataPoint,
} from './scoring.types.js';

export class ScoringEngine {
    private config: ScoringConfig;

    constructor(config: Partial<ScoringConfig> = {}) {
        this.config = { ...DEFAULT_SCORING_CONFIG, ...config };
    }

    // ============================================
    // MAIN EVALUATION
    // ============================================

    evaluate(pool: PoolData, history: HistoricalData | undefined): TokenScore {
        // Compute all pillar data
        const trend = this.computeTrend(pool, history);
        const volume = this.computeVolume(pool, history);
        const poolHealth = this.computePoolHealth(pool, history);
        const risk = this.computeRisk(pool);
        const tired = this.computeTiredCoin(pool, history, trend);

        // Score each pillar
        const pillars = this.scorePillars(trend, volume, poolHealth, risk);

        // Determine approval
        const { isApproved, reason } = this.determineApproval(pillars, tired, trend);

        return {
            address: pool.tokenAddress,
            symbol: pool.symbol || 'UNKNOWN',
            pillars,
            trend,
            volume,
            poolHealth,
            risk,
            tired,
            isApproved,
            approvalReason: reason,
            timestamp: Date.now(),
        };
    }

    // ============================================
    // PILLAR 1: TREND (0-3 pts)
    // ============================================

    private computeTrend(pool: PoolData, history: HistoricalData | undefined): TrendData {
        if (!history || history.points.length < 3) {
            return this.getDefaultTrend(pool);
        }

        const prices = history.points.map(p => p.price);
        const currentPrice = pool.price;
        const avgPrice = history.avgPrice || this.average(prices);

        // Price vs average
        const priceVsAvg = avgPrice > 0 ? (currentPrice - avgPrice) / avgPrice : 0;

        // Count higher lows and lower highs
        const { higherLows, lowerHighs } = this.countPivots(prices);

        // Detect trend
        const isUp = priceVsAvg > 0.02 && higherLows >= this.config.HIGHER_LOWS_MIN;
        const isDown = priceVsAvg < -0.02 && lowerHighs >= 2;
        const isSideways = !isUp && !isDown;

        // Detect breakdowns (price dropped more than threshold from recent high)
        const recentHigh = Math.max(...prices.slice(-5), currentPrice);
        const dropFromHigh = recentHigh > 0 ? (recentHigh - currentPrice) / recentHigh : 0;
        const breakDown = dropFromHigh >= this.config.TREND_BREAK_THRESHOLD && isDown;

        // Detect breakup
        const recentLow = Math.min(...prices.slice(-5), currentPrice);
        const riseFromLow = recentLow > 0 ? (currentPrice - recentLow) / recentLow : 0;
        const breakUp = riseFromLow >= this.config.TREND_BREAK_THRESHOLD && isUp;

        // Calculate strength (0-100)
        const strength = this.calculateTrendStrength(prices, currentPrice);

        return {
            isUp,
            isDown,
            isSideways,
            breakUp,
            breakDown,
            strength,
            priceVsAvg,
            consecutiveHigherLows: higherLows,
            consecutiveLowerHighs: lowerHighs,
        };
    }

    private getDefaultTrend(pool: PoolData): TrendData {
        return {
            isUp: false,
            isDown: false,
            isSideways: true,
            breakUp: false,
            breakDown: false,
            strength: 50,
            priceVsAvg: 0,
            consecutiveHigherLows: 0,
            consecutiveLowerHighs: 0,
        };
    }

    private countPivots(prices: number[]): { higherLows: number; lowerHighs: number } {
        if (prices.length < 3) return { higherLows: 0, lowerHighs: 0 };

        const lows: number[] = [];
        const highs: number[] = [];

        // Find local lows and highs
        for (let i = 1; i < prices.length - 1; i++) {
            if (prices[i] < prices[i - 1] && prices[i] <= prices[i + 1]) {
                lows.push(prices[i]);
            }
            if (prices[i] > prices[i - 1] && prices[i] >= prices[i + 1]) {
                highs.push(prices[i]);
            }
        }

        // Count consecutive higher lows
        let higherLows = 0;
        for (let i = 1; i < lows.length; i++) {
            if (lows[i] > lows[i - 1]) higherLows++;
            else break; // Must be consecutive
        }

        // Count consecutive lower highs
        let lowerHighs = 0;
        for (let i = 1; i < highs.length; i++) {
            if (highs[i] < highs[i - 1]) lowerHighs++;
            else break;
        }

        return { higherLows, lowerHighs };
    }

    private calculateTrendStrength(prices: number[], currentPrice: number): number {
        if (prices.length < 2) return 50;

        const changes: number[] = [];
        for (let i = 1; i < prices.length; i++) {
            if (prices[i - 1] > 0) {
                changes.push((prices[i] - prices[i - 1]) / prices[i - 1]);
            }
        }

        const avgChange = this.average(changes);
        const consistency = changes.filter(c => Math.sign(c) === Math.sign(avgChange)).length / changes.length;

        // Strength = how consistent and strong the direction is
        const strength = Math.min(100, Math.max(0, 50 + (avgChange * 100 * 5) + (consistency - 0.5) * 50));
        return Math.round(strength);
    }

    // ============================================
    // PILLAR 2: VOLUME/VOLATILITY (0-3 pts)
    // ============================================

    private computeVolume(pool: PoolData, history: HistoricalData | undefined): VolumeData {
        const vol24h = (pool.volume1h || pool.volume5m * 12) * 24; // Estimate 24h
        const tvl = pool.tvl || 1;
        const vol24hToTvl = vol24h / tvl;

        // Calculate 7d range
        let range7d = 0;
        if (history && history.high7d > 0 && history.low7d > 0) {
            range7d = (history.high7d - history.low7d) / history.low7d;
        }

        // Volume trend
        let volumeTrend: 'UP' | 'DOWN' | 'STABLE' = 'STABLE';
        let isCollapsing = false;

        if (history && history.points.length >= 3) {
            const recentVolumes = history.points.slice(-5).map(p => p.volume);
            const olderVolumes = history.points.slice(-10, -5).map(p => p.volume);

            const recentAvg = this.average(recentVolumes);
            const olderAvg = this.average(olderVolumes) || recentAvg;

            if (recentAvg > olderAvg * 1.2) volumeTrend = 'UP';
            else if (recentAvg < olderAvg * 0.7) volumeTrend = 'DOWN';

            isCollapsing = recentAvg < olderAvg * 0.5;
        }

        return {
            vol24hToTvl,
            range7d,
            volumeTrend,
            isCollapsing,
        };
    }

    // ============================================
    // PILLAR 3: POOL HEALTH (0-3 pts)
    // ============================================

    private computePoolHealth(pool: PoolData, history: HistoricalData | undefined): PoolHealthData {
        const tvl = pool.tvl || 0;
        const tvlInRange = tvl >= this.config.TVL_MIN && tvl <= this.config.TVL_MAX;

        // TVL stability
        let tvlStability = 1;
        if (history && history.maxTvl7d > 0) {
            tvlStability = tvl / history.maxTvl7d;
        }

        // Liquidity depth (simplified - assume good if TVL > 50k)
        const liquidityDepth = Math.min(1, tvl / 100000);

        // Meteora volume share (we don't have this data, assume 0.5)
        const meteoraVolumeShare = 0.5;

        return {
            tvlInRange,
            tvlStability,
            meteoraVolumeShare,
            liquidityDepth,
        };
    }

    // ============================================
    // PILLAR 4: RISK (0-2 pts)
    // ============================================

    private computeRisk(pool: PoolData): RiskData {
        const mcap = pool.mcap || 0;
        const mcapOk = mcap >= this.config.MCAP_MIN;

        // Age check - we don't have this data, assume OK for now
        const ageOk = true;

        // Red flags - basic check
        const hasRedFlags = mcap < 50000 || pool.tvl < 5000;

        // Concentration risk - we don't have holder data
        const concentrationRisk = false;

        return {
            mcapOk,
            ageOk,
            hasRedFlags,
            concentrationRisk,
        };
    }

    // ============================================
    // TIRED COIN DETECTION
    // ============================================

    private computeTiredCoin(
        pool: PoolData,
        history: HistoricalData | undefined,
        trend: TrendData
    ): TiredCoinData {
        let isTired = false;
        let distanceFromATH = 0;
        let volumeDivergence = false;
        const reason: string[] = [];

        if (history && history.ath30d > 0) {
            distanceFromATH = (history.ath30d - pool.price) / history.ath30d;

            // Price far from ATH with lower highs
            if (distanceFromATH >= this.config.TIRED_ATH_DISTANCE &&
                trend.consecutiveLowerHighs >= this.config.TIRED_LOWER_HIGHS) {
                isTired = true;
                reason.push(`${(distanceFromATH * 100).toFixed(0)}% abaixo do ATH`);
                reason.push(`${trend.consecutiveLowerHighs} lower highs consecutivos`);
            }
        }

        // Volume divergence - volume dropping while price tries to rise
        if (trend.isUp && history) {
            const volumes = history.points.map(p => p.volume);
            const recentVol = this.average(volumes.slice(-3));
            const olderVol = this.average(volumes.slice(-6, -3)) || recentVol;

            if (recentVol < olderVol * 0.7) {
                volumeDivergence = true;
                if (trend.isUp) {
                    isTired = true;
                    reason.push('Volume caindo com preço subindo (divergência)');
                }
            }
        }

        return {
            isTired,
            distanceFromATH,
            volumeDivergence,
            consecutiveLowerHighs: trend.consecutiveLowerHighs,
            reason: reason.join('; ') || 'Token ok',
        };
    }

    // ============================================
    // SCORING
    // ============================================

    private scorePillars(
        trend: TrendData,
        volume: VolumeData,
        poolHealth: PoolHealthData,
        risk: RiskData
    ): PillarScores {
        // Pilar 1 - Trend (0-3)
        let trendScore = 0;
        if (trend.priceVsAvg > 0) trendScore++; // Price > average
        if (trend.consecutiveHigherLows >= this.config.HIGHER_LOWS_MIN) trendScore++; // HH/HL structure
        if (trend.strength >= 60) trendScore++; // Strong trend

        // Pilar 2 - Volume (0-3)
        let volumeScore = 0;
        if (volume.vol24hToTvl >= this.config.VOLUME_TVL_RATIO_MIN) volumeScore++;
        if (volume.range7d >= this.config.RANGE_7D_MIN) volumeScore++;
        if (!volume.isCollapsing) volumeScore++;

        // Pilar 3 - Pool Health (0-3)
        let poolScore = 0;
        if (poolHealth.tvlInRange) poolScore++;
        if (poolHealth.tvlStability >= this.config.TVL_STABILITY_MIN) poolScore++;
        if (poolHealth.liquidityDepth >= 0.5) poolScore++;

        // Pilar 4 - Risk (0-2)
        let riskScore = 0;
        if (risk.mcapOk) riskScore++;
        if (!risk.hasRedFlags && risk.ageOk) riskScore++;

        return {
            trend: trendScore,
            volume: volumeScore,
            poolHealth: poolScore,
            risk: riskScore,
            total: trendScore + volumeScore + poolScore + riskScore,
        };
    }

    // ============================================
    // APPROVAL DECISION
    // ============================================

    private determineApproval(
        pillars: PillarScores,
        tired: TiredCoinData,
        trend: TrendData
    ): { isApproved: boolean; reason: string } {
        const reasons: string[] = [];

        // Check trend breakdown first (nuclear option)
        if (trend.breakDown) {
            return {
                isApproved: false,
                reason: '🚨 TREND BREAKDOWN: Quebra de tendência detectada - forçar saída',
            };
        }

        // Check tired coin
        if (tired.isTired) {
            reasons.push(`😴 TIRED COIN: ${tired.reason}`);
        }

        // Check score thresholds
        if (pillars.total < this.config.SCORE_MIN) {
            reasons.push(`📊 Score baixo: ${pillars.total}/${this.config.SCORE_MIN} necessário`);
        }

        if (pillars.trend < this.config.PILAR1_MIN) {
            reasons.push(`📉 Pilar Tendência: ${pillars.trend}/${this.config.PILAR1_MIN} necessário`);
        }

        if (pillars.volume < this.config.PILAR2_MIN) {
            reasons.push(`📊 Pilar Volume: ${pillars.volume}/${this.config.PILAR2_MIN} necessário`);
        }

        // Decision
        const isApproved =
            pillars.total >= this.config.SCORE_MIN &&
            pillars.trend >= this.config.PILAR1_MIN &&
            pillars.volume >= this.config.PILAR2_MIN &&
            !tired.isTired;

        if (isApproved) {
            return {
                isApproved: true,
                reason: `✅ APROVADO: Score ${pillars.total}/11 | T${pillars.trend} V${pillars.volume} P${pillars.poolHealth} R${pillars.risk}`,
            };
        }

        return {
            isApproved: false,
            reason: `❌ REJEITADO: ${reasons.join(' | ')}`,
        };
    }

    // ============================================
    // HELPER FUNCTIONS
    // ============================================

    private average(arr: number[]): number {
        if (arr.length === 0) return 0;
        return arr.reduce((a, b) => a + b, 0) / arr.length;
    }

    // ============================================
    // EMPTY HISTORICAL DATA FACTORY
    // ============================================

    static createEmptyHistory(): HistoricalData {
        return {
            points: [],
            high7d: 0,
            low7d: Infinity,
            maxTvl7d: 0,
            ath30d: 0,
            avgPrice: 0,
            avgVolume: 0,
        };
    }

    static updateHistory(
        history: HistoricalData,
        point: { price: number; tvl: number; volume: number }
    ): HistoricalData {
        const newPoint: HistoricalDataPoint = {
            ...point,
            timestamp: Date.now(),
        };

        // Keep last 100 points (about 16 hours at 10-min intervals)
        const points = [...history.points, newPoint].slice(-100);

        // Recalculate stats
        const prices = points.map(p => p.price);
        const volumes = points.map(p => p.volume);
        const tvls = points.map(p => p.tvl);

        return {
            points,
            high7d: Math.max(...prices, history.high7d),
            low7d: Math.min(...prices.filter(p => p > 0), history.low7d),
            maxTvl7d: Math.max(...tvls, history.maxTvl7d),
            ath30d: Math.max(...prices, history.ath30d),
            avgPrice: prices.reduce((a, b) => a + b, 0) / prices.length,
            avgVolume: volumes.reduce((a, b) => a + b, 0) / volumes.length,
        };
    }
}
