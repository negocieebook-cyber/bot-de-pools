/**
 * Strategy Engine with 2-Layer Architecture
 * 
 * LAYER 1: Scoring Filter (Camada 1)
 * - Evaluates token/pool using 4-pillar scoring
 * - Must pass: score >= 7, pilar1 >= 2, pilar2 >= 2, not tired
 * - Global protection: trend.breakDown forces OUTSIDE
 * 
 * LAYER 2: 6-Box State Machine (Camada 2)
 * - Only runs for tokens that pass Layer 1
 * - Classifies into BOX_1 through BOX_6 or OUTSIDE
 */

import { PoolData, TokenState, BoxType, HistoricalData, TokenScore } from '../types/index.js';
import { StrategyFilters } from './filters.js';
import { ScoringEngine } from './scoring.engine.js';

interface BoxAnalysis {
    box: BoxType;
    reason: string;
}

interface AnalysisResult {
    state: TokenState;
    score: TokenScore;
    possibleBox?: BoxType;  // Box que seria classificada se passasse Layer 1 (para alertas)
    possibleBoxReason?: string;
}

export class StrategyEngine {
    private scoring: ScoringEngine;

    constructor(
        private filters: StrategyFilters,
        scoringEngine?: ScoringEngine
    ) {
        this.scoring = scoringEngine || new ScoringEngine();
    }

    /**
     * Main analysis function with 2-layer architecture
     */
    analyze(
        pool: PoolData,
        currentState?: TokenState,
        history?: HistoricalData,
        symbol?: string
    ): AnalysisResult {
        // ============================================
        // LAYER 1: SCORING FILTER
        // ============================================
        const score = this.scoring.evaluate(pool, history);

        // Check global protection first (trend breakdown = nuclear option)
        if (score.trend.breakDown) {
            console.log(`🚨 [${pool.symbol}] TREND BREAKDOWN - Forçando saída`);
            return {
                state: this.forceOutside(pool, currentState, '🚨 TREND BREAKDOWN: Forçar saída imediata'),
                score,
            };
        }

        // If not approved by Layer 1, calculate possible box for alerts
        if (!score.isApproved) {
            console.log(`❌ [${pool.symbol}] Layer 1 rejeitou: ${score.approvalReason}`);

            // Still calculate what box it WOULD be for alerting purposes
            const tempState: TokenState = {
                address: pool.tokenAddress,
                symbol: pool.symbol || 'UNKNOWN',
                currentBox: 'OUTSIDE',
                lastBox: currentState?.lastBox || 'OUTSIDE',
                boxReason: '',
                pMax: currentState?.pMax || pool.price,
                pMin: currentState?.pMin || pool.price * 0.5,
                isInPosition: false,
                lastUpdate: Date.now(),
                trend: 'SIDEWAYS',
            };
            const possibleAnalysis = this.classifyBox(pool, tempState, score);

            return {
                state: this.forceOutside(pool, currentState, score.approvalReason),
                score,
                possibleBox: possibleAnalysis.box,
                possibleBoxReason: possibleAnalysis.reason,
            };
        }

        // ============================================
        // LAYER 2: 6-BOX STATE MACHINE
        // ============================================
        console.log(`✅ [${pool.symbol}] Layer 1 aprovou: ${score.approvalReason}`);

        // If no state exists, initialize one
        if (!currentState) {
            const state = this.initializeState(pool, symbol, score);
            return { state, score };
        }

        const newState = { ...currentState };
        newState.lastUpdate = Date.now();

        // Update symbol if provided
        if (symbol) {
            newState.symbol = symbol;
        }

        // Update trend from scoring
        newState.trend = score.trend.isUp ? 'UP' : score.trend.isDown ? 'DOWN' : 'SIDEWAYS';

        // Update Highs and Lows (Pmax, Pmin) for the current leg
        if (pool.price > newState.pMax) {
            newState.pMax = pool.price;
        }
        if (pool.price < newState.pMin) {
            newState.pMin = pool.price;
        }

        // Determine current Box Classification with reason
        const analysis = this.classifyBox(pool, newState, score);

        // State Machine Transition Logic
        if (newState.currentBox !== analysis.box) {
            console.log(`📦 [${pool.symbol}] Transição: ${newState.currentBox} -> ${analysis.box}`);
            newState.lastBox = newState.currentBox;
            newState.currentBox = analysis.box;
        }

        newState.boxReason = analysis.reason;

        return { state: newState, score };
    }

    /**
     * Legacy analyze method for backward compatibility
     */
    analyzeLegacy(pool: PoolData, currentState?: TokenState, symbol?: string): TokenState {
        const result = this.analyze(pool, currentState, undefined, symbol);
        return result.state;
    }

    private forceOutside(
        pool: PoolData,
        currentState: TokenState | undefined,
        reason: string
    ): TokenState {
        return {
            address: pool.tokenAddress,
            symbol: currentState?.symbol || pool.symbol || 'UNKNOWN',
            currentBox: 'OUTSIDE',
            lastBox: currentState?.currentBox || 'OUTSIDE',
            boxReason: reason,
            pMax: currentState?.pMax || pool.price,
            pMin: currentState?.pMin || pool.price,
            isInPosition: false, // Force close position
            entryPrice: currentState?.entryPrice,
            entryTime: currentState?.entryTime,
            lastUpdate: Date.now(),
            trend: 'DOWN', // Assume downtrend when forcing out
        };
    }

    private initializeState(pool: PoolData, symbol?: string, score?: TokenScore): TokenState {
        const analysis = this.classifyBoxInitial(pool);
        return {
            address: pool.tokenAddress,
            symbol: symbol || pool.symbol || 'UNKNOWN',
            currentBox: analysis.box,
            lastBox: 'OUTSIDE',
            boxReason: analysis.reason,
            pMax: pool.price,
            pMin: pool.price,
            isInPosition: false,
            lastUpdate: Date.now(),
            trend: score?.trend.isUp ? 'UP' : score?.trend.isDown ? 'DOWN' : 'SIDEWAYS',
        };
    }

    private classifyBoxInitial(pool: PoolData): BoxAnalysis {
        // For new tokens, we don't have price history, so we can't calculate Fibonacci
        // Just check basic conditions
        const { tvl, volume5m, mcap } = pool;

        if (volume5m > 300_000 && tvl > 100_000) {
            return {
                box: 'BOX_1',
                reason: '🔥 MANIA: Vol 5m muito alto ($' + this.formatNum(volume5m) + ') + TVL alto ($' + this.formatNum(tvl) + ')'
            };
        }

        return {
            box: 'OUTSIDE',
            reason: '⏳ Aguardando: Primeiro ciclo, coletando dados de preço histórico para calcular Fibonacci'
        };
    }

    private classifyBox(pool: PoolData, state: TokenState, score: TokenScore): BoxAnalysis {
        const { price, tvl, volume5m, mcap } = pool;
        const pMax = state.pMax || price;
        const pMin = state.pMin || (price * 0.5);

        const range = pMax - pMin;
        const rangePos = (range === 0) ? 1 : (price - pMin) / range;
        const percentFromHigh = ((pMax - price) / pMax * 100).toFixed(1);

        // Add score info to reasons
        const scoreInfo = `[Score: ${score.pillars.total}/11 | T${score.pillars.trend} V${score.pillars.volume} P${score.pillars.poolHealth} R${score.pillars.risk}]`;

        // Box 1: High Risk / Mania
        if (rangePos > 0.85 && volume5m > 300_000) {
            return {
                box: 'BOX_1',
                reason: `🔥 MANIA ATIVA: Preço perto do topo (${(rangePos * 100).toFixed(0)}%), Vol 5m = $${this.formatNum(volume5m)}. NÃO ENTRAR. ${scoreInfo}`
            };
        }

        // Box 2: Mid Risk / 0.618 pullback (price at 58-66% of range)
        // Now also requires mcap check AND score approval
        if (rangePos >= 0.58 && rangePos <= 0.66) {
            if (this.filters.isEligibleForBox2(pool)) {
                return {
                    box: 'BOX_2',
                    reason: `✅ ZONA 0.618: Preço no Golden Pocket (${(rangePos * 100).toFixed(0)}%). Mcap $${this.formatNum(mcap)} OK. ENTRADA AGRESSIVA. ${scoreInfo}`
                };
            } else {
                return {
                    box: 'OUTSIDE',
                    reason: `⚠️ Preço na zona 0.618, MAS Mcap ($${this.formatNum(mcap)}) < $2M. Aguardar Box 3. ${scoreInfo}`
                };
            }
        }

        // Box 3: Low Risk / Deep pullback (price at 15-30% of range = "78.6% retrace")
        if (rangePos <= 0.30 && rangePos >= 0.15) {
            return {
                box: 'BOX_3',
                reason: `✅ ZONA 0.786: Retração profunda (${percentFromHigh}% do topo). Low risk. ENTRADA DEFENSIVA. ${scoreInfo}`
            };
        }

        // Box 4: Re-acceleration (After Box 3, price rising with uptrend)
        // Now also checks trend from scoring
        if (state.lastBox === 'BOX_3' && rangePos > 0.30 && rangePos < 0.60) {
            if (score.trend.isUp) {
                return {
                    box: 'BOX_4',
                    reason: `📈 REACELERAÇÃO: Saindo de Box 3, preço subindo (${(rangePos * 100).toFixed(0)}%), tendência UP confirmada. ${scoreInfo}`
                };
            } else {
                return {
                    box: 'BOX_4',
                    reason: `📈 REACELERAÇÃO: Saindo de Box 3, preço subindo (${(rangePos * 100).toFixed(0)}%). ⚠️ Tendência não confirmada. ${scoreInfo}`
                };
            }
        }

        // Box 5: Distribution (Failed to make new high) - now uses tired coin info
        if (rangePos > 0.80 && rangePos < 0.95 && volume5m < 100_000) {
            const tiredWarning = score.tired.isTired ? ' 😴 TOKEN EXAUSTO!' : '';
            return {
                box: 'BOX_5',
                reason: `⚠️ DISTRIBUIÇÃO: Preço alto (${(rangePos * 100).toFixed(0)}%) mas volume baixo ($${this.formatNum(volume5m)}).${tiredWarning} AÇÃO: Considerar venda. ${scoreInfo}`
            };
        }

        // Box 6: Last breath (very low TVL) - high risk
        if (tvl < 20_000 && volume5m > 5_000) {
            return {
                box: 'BOX_6',
                reason: `💀 ÚLTIMO SUSPIRO: TVL muito baixo ($${this.formatNum(tvl)}) mas ainda tem volume. ALTO RISCO. ${scoreInfo}`
            };
        }

        // OUTSIDE - Give specific reason with score context
        if (rangePos > 0.66 && rangePos <= 0.85) {
            return {
                box: 'OUTSIDE',
                reason: `⏳ Preço entre zonas (${(rangePos * 100).toFixed(0)}%). Aguardando pullback para 0.618 ou menor. ${scoreInfo}`
            };
        }

        if (rangePos < 0.15) {
            return {
                box: 'OUTSIDE',
                reason: `📉 Preço muito baixo (${(rangePos * 100).toFixed(0)}% do range). Possível rug ou fundo. Monitorando. ${scoreInfo}`
            };
        }

        if (rangePos > 0.30 && rangePos < 0.58) {
            return {
                box: 'OUTSIDE',
                reason: `⏳ PREÇO ENTRE ZONAS (${(rangePos * 100).toFixed(0)}%): Não está na zona 0.618 nem 0.786. Aguardar melhor entrada. ${scoreInfo}`
            };
        }

        return {
            box: 'OUTSIDE',
            reason: `⏳ Condições não atendem nenhum Box. Preço: ${(rangePos * 100).toFixed(0)}% do range. ${scoreInfo}`
        };
    }

    private formatNum(n: number): string {
        if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
        if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
        return n.toFixed(0);
    }
}
