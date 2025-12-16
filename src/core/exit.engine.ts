/**
 * Exit Engine - Módulo Avançado de Saída
 * 
 * Camada de saída que opera sobre a estratégia 6-Box existente.
 * 
 * Funcionalidades:
 * 1. Detecção de Rug (saída emergencial)
 * 2. Supertrend simplificado (baseado em volatilidade histórica)
 * 3. Modo Recovery com Fibonacci (após dump)
 * 4. Regra de vela verde (sempre sair em verde, exceto rug)
 * 5. Tired coin detection melhorada
 * 6. Saída por Box específica
 */

import { PoolData, HistoricalData, BoxType, TokenScore } from '../types/index.js';
import {
    ExitConfig,
    DEFAULT_EXIT_CONFIG,
    ExitModuleState,
    ExitDecision,
    ExitSignalData,
    ExitType,
    ExitUrgency,
    ExitMode,
    SupertrendData,
    SupertrendState,
    ExitFibonacci,
    RugDetection,
    CandleColor,
} from './exit.types.js';

interface TokenStateForExit {
    address: string;
    symbol: string;
    currentBox: BoxType;
    lastBox: BoxType;
    isInPosition: boolean;
    entryPrice?: number;
    entryTime?: number;
    pMax: number;
    pMin: number;
    exitState?: ExitModuleState;
}

export class ExitEngine {
    private config: ExitConfig;

    constructor(config: Partial<ExitConfig> = {}) {
        this.config = { ...DEFAULT_EXIT_CONFIG, ...config };
    }

    // ============================================
    // MAIN PROCESS - Processa decisão de saída
    // ============================================

    process(
        pool: PoolData,
        tokenState: TokenStateForExit,
        history: HistoricalData | undefined,
        score: TokenScore
    ): ExitDecision {
        // Inicializar ou recuperar estado de saída
        let exitState = this.getOrCreateExitState(tokenState, pool);

        // 1. SEMPRE verificar rug primeiro - prioridade máxima
        const rugCheck = this.detectRug(pool, exitState, history);
        if (rugCheck.isRug) {
            console.log(`🚨 [${pool.symbol}] RUG DETECTADO! Saída emergencial.`);
            return this.createEmergencyExit(pool, tokenState, exitState, rugCheck);
        }

        // 2. Atualizar Supertrend
        exitState.supertrend = this.computeSupertrend(pool, history, exitState.supertrend);

        // 3. Verificar quebra de suporte Supertrend → entrar em Recovery
        if (exitState.supertrend.supportBreak && exitState.mode === 'NORMAL') {
            console.log(`📉 [${pool.symbol}] Supertrend BREAK! Entrando em modo RECOVERY.`);
            exitState = this.enterRecoveryMode(pool, history, exitState);
        }

        // 4. Se não está em posição, não precisa processar saída
        if (!tokenState.isInPosition) {
            return {
                shouldExit: false,
                newExitState: exitState,
            };
        }

        // 5. Processar saída baseado no modo atual
        const exitDecision = this.processExitByMode(
            pool,
            tokenState,
            exitState,
            history,
            score
        );

        // 6. Se tem intenção de saída, aplicar regra de vela verde
        if (exitDecision.shouldExit && exitState.pendingExitUrgency !== ExitUrgency.EMERGENCY) {
            return this.applyGreenCandleRule(pool, tokenState, exitState, exitDecision);
        }

        return exitDecision;
    }

    // ============================================
    // RUG DETECTION
    // ============================================

    private detectRug(
        pool: PoolData,
        exitState: ExitModuleState,
        history: HistoricalData | undefined
    ): RugDetection {
        const now = Date.now();
        const timeDiff = now - exitState.lastPriceTime;

        // Só verifica se passou tempo suficiente e temos dados anteriores
        if (timeDiff < 10000 || exitState.lastPrice === 0) {
            // Atualizar tracking
            exitState.lastPrice = pool.price;
            exitState.lastTvl = pool.tvl;
            exitState.lastPriceTime = now;

            return {
                isRug: false,
                priceDropPercent: 0,
                tvlDropPercent: 0,
                timeWindowMs: timeDiff,
                reason: 'Dados insuficientes',
            };
        }

        // Calcular quedas
        const priceDropPercent = exitState.lastPrice > 0
            ? (exitState.lastPrice - pool.price) / exitState.lastPrice
            : 0;

        const tvlDropPercent = exitState.lastTvl > 0
            ? (exitState.lastTvl - pool.tvl) / exitState.lastTvl
            : 0;

        // Atualizar tracking para próximo ciclo
        exitState.lastPrice = pool.price;
        exitState.lastTvl = pool.tvl;
        exitState.lastPriceTime = now;

        // Verificar se é rug
        const isPriceRug = priceDropPercent >= this.config.RUG_PRICE_DROP_THRESHOLD;
        const isTvlRug = tvlDropPercent >= this.config.RUG_TVL_DROP_THRESHOLD;

        // Rug = queda brusca de preço E queda de TVL (removeram liquidez)
        const isRug = isPriceRug && isTvlRug && timeDiff <= this.config.RUG_TIME_WINDOW_MS;

        let reason = '';
        if (isRug) {
            reason = `Queda de ${(priceDropPercent * 100).toFixed(1)}% no preço e ${(tvlDropPercent * 100).toFixed(1)}% no TVL em ${Math.round(timeDiff / 1000)}s`;
        }

        return {
            isRug,
            priceDropPercent,
            tvlDropPercent,
            timeWindowMs: timeDiff,
            reason,
        };
    }

    // ============================================
    // SUPERTREND (Simplificado)
    // ============================================

    private computeSupertrend(
        pool: PoolData,
        history: HistoricalData | undefined,
        previousSupertrend?: SupertrendData
    ): SupertrendData {
        // Calcular ATR aproximado usando range histórico
        let atrApprox = 0;
        if (history && history.high7d > 0 && history.low7d > 0 && history.low7d < Infinity) {
            // Range 7d / 7 dias / 24 horas * sqrt(períodos) como aproximação
            const range7d = history.high7d - history.low7d;
            const avgPrice = history.avgPrice || pool.price;
            atrApprox = (range7d / avgPrice) * 0.1; // ~10% do range como ATR diário
        } else {
            atrApprox = 0.05; // 5% default
        }

        const multiplier = this.config.SUPERTREND_MULTIPLIER;
        const atrValue = pool.price * atrApprox * multiplier;

        // Linhas de suporte e resistência
        const supportLine = pool.price - atrValue;
        const resistanceLine = pool.price + atrValue;

        // Determinar estado baseado na tendência do score
        let state: SupertrendState = previousSupertrend?.state || 'BULL';

        // Se preço está abaixo do suporte anterior, virou BEAR
        if (previousSupertrend && pool.price < previousSupertrend.supportLine) {
            state = 'BEAR';
        }
        // Se preço está acima da resistência anterior, virou BULL
        else if (previousSupertrend && pool.price > previousSupertrend.resistanceLine) {
            state = 'BULL';
        }

        // Detectar quebras
        const supportBreak = state === 'BULL' && previousSupertrend
            ? pool.price < previousSupertrend.supportLine
            : false;

        const resistanceTouch = state === 'BEAR' && previousSupertrend
            ? pool.price >= previousSupertrend.resistanceLine * 0.98
            : false;

        return {
            state,
            supportLine: state === 'BULL' ? supportLine : previousSupertrend?.supportLine || supportLine,
            resistanceLine: state === 'BEAR' ? resistanceLine : previousSupertrend?.resistanceLine || resistanceLine,
            supportBreak,
            resistanceTouch,
            atrApprox,
        };
    }

    // ============================================
    // RECOVERY MODE
    // ============================================

    private enterRecoveryMode(
        pool: PoolData,
        history: HistoricalData | undefined,
        exitState: ExitModuleState
    ): ExitModuleState {
        const newState = { ...exitState };
        newState.mode = 'RECOVERY';
        newState.recoveryStartTime = Date.now();

        // Calcular Fibonacci de recovery
        const dumpHigh = history?.high7d || pool.price * 1.3;
        const dumpLow = pool.price;
        const range = dumpHigh - dumpLow;

        // Verificar se dump foi extremo (>25% de queda)
        const dropPercent = range / dumpHigh;
        const isDumpExtreme = dropPercent >= this.config.DUMP_EXTREME_THRESHOLD;

        // Calcular níveis Fib de saída
        // Fib teal = 51% do range (resistência moderada)
        // Fib yellow = 49% do range (resistência forte)
        const fibTeal = dumpLow + (range * this.config.FIB_TEAL_LEVEL);
        const fibYellow = dumpLow + (range * this.config.FIB_YELLOW_LEVEL);

        newState.recoveryFibs = {
            dumpHigh,
            dumpLow,
            fibTeal,
            fibYellow,
            isDumpExtreme,
            range,
        };

        console.log(`📊 [Recovery] Fibs calculados: Teal=$${fibTeal.toFixed(8)}, Yellow=$${fibYellow.toFixed(8)}`);

        return newState;
    }

    // ============================================
    // PROCESS EXIT BY MODE
    // ============================================

    private processExitByMode(
        pool: PoolData,
        tokenState: TokenStateForExit,
        exitState: ExitModuleState,
        history: HistoricalData | undefined,
        score: TokenScore
    ): ExitDecision {
        const currentBox = tokenState.currentBox;

        // ============================================
        // MODO RECOVERY - Aguardando pump até Fib
        // ============================================
        if (exitState.mode === 'RECOVERY' && exitState.recoveryFibs) {
            const fibs = exitState.recoveryFibs;

            // Se dump não foi extremo, alvo = Fib Teal (0.51)
            if (!fibs.isDumpExtreme && pool.price >= fibs.fibTeal) {
                return this.createExitDecision(
                    pool,
                    tokenState,
                    exitState,
                    'RECOVERY_FIB_TEAL',
                    ExitUrgency.EXECUTE,
                    `Preço atingiu Fib Teal ($${fibs.fibTeal.toFixed(8)}) - Recovery completo`
                );
            }

            // Se dump foi extremo, alvo = Fib Yellow (0.49)
            if (fibs.isDumpExtreme && pool.price >= fibs.fibYellow) {
                return this.createExitDecision(
                    pool,
                    tokenState,
                    exitState,
                    'RECOVERY_FIB_YELLOW',
                    ExitUrgency.EXECUTE,
                    `Preço atingiu Fib Yellow ($${fibs.fibYellow.toFixed(8)}) - Recovery de dump extremo`
                );
            }

            // Ainda em recovery, não sair
            return { shouldExit: false, newExitState: exitState };
        }

        // ============================================
        // MODO NORMAL - Processar por Box
        // ============================================

        // Verificar stop loss primeiro
        if (tokenState.entryPrice && tokenState.entryPrice > 0) {
            const dropFromEntry = (tokenState.entryPrice - pool.price) / tokenState.entryPrice;
            if (dropFromEntry >= this.config.STOP_LOSS_PERCENT) {
                return this.createExitDecision(
                    pool,
                    tokenState,
                    exitState,
                    'STOP_LOSS',
                    ExitUrgency.EXECUTE,
                    `Stop Loss atingido: ${(dropFromEntry * 100).toFixed(1)}% de perda`
                );
            }
        }

        // Verificar tired coin
        if (score.tired.isTired) {
            // Se preço recuperou até resistência, sair
            if (exitState.supertrend.resistanceTouch) {
                return this.createExitDecision(
                    pool,
                    tokenState,
                    exitState,
                    'TIRED_COIN',
                    ExitUrgency.EXECUTE,
                    `Token exausto + preço tocou resistência: ${score.tired.reason}`
                );
            }
        }

        // ============================================
        // SAÍDA POR BOX ESPECÍFICA
        // ============================================

        switch (currentBox) {
            case 'BOX_5':
                // Distribuição - Preparar saída
                // Qualquer break de trendline/supertrend = saída direta
                if (exitState.supertrend.supportBreak || score.trend.breakDown) {
                    return this.createExitDecision(
                        pool,
                        tokenState,
                        exitState,
                        'SUPERTREND_BREAK',
                        ExitUrgency.EXECUTE,
                        'Box 5 (Distribuição) + Quebra de suporte - Não insistir'
                    );
                }
                // Marcar para preparar saída
                exitState.exitIntent = true;
                exitState.pendingExitType = 'TAKE_PROFIT';
                exitState.pendingExitUrgency = ExitUrgency.PREPARE;
                break;

            case 'BOX_6':
                // Último suspiro - Primeiro pump forte = saída
                const bounceFromLow = tokenState.pMin > 0
                    ? (pool.price - tokenState.pMin) / tokenState.pMin
                    : 0;

                if (bounceFromLow >= 0.10) { // 10% bounce = sair
                    return this.createExitDecision(
                        pool,
                        tokenState,
                        exitState,
                        'TAKE_PROFIT',
                        ExitUrgency.EXECUTE,
                        `Box 6 - Primeiro pump forte (+${(bounceFromLow * 100).toFixed(1)}%) - Saída imediata`
                    );
                }
                break;

            case 'BOX_1':
                // High Risk - Qualquer fraqueza = recovery
                if (exitState.supertrend.state === 'BEAR') {
                    exitState = this.enterRecoveryMode(pool, history, exitState);
                }
                break;

            case 'BOX_2':
            case 'BOX_3':
            case 'BOX_4':
                // Boxes de lucro - Take profit em resistências
                // Verificar se atingiu alvo de fees/lucro
                if (tokenState.entryPrice && tokenState.entryPrice > 0) {
                    const profitPercent = (pool.price - tokenState.entryPrice) / tokenState.entryPrice;

                    if (profitPercent >= this.config.TARGET_FEE_PERCENT) {
                        // Verificar se está perto de resistência
                        if (exitState.supertrend.state === 'BULL' &&
                            pool.price >= tokenState.pMax * 0.95) {
                            return this.createExitDecision(
                                pool,
                                tokenState,
                                exitState,
                                'TAKE_PROFIT',
                                ExitUrgency.EXECUTE,
                                `Take Profit: +${(profitPercent * 100).toFixed(1)}% de lucro, perto do topo`
                            );
                        }
                    }
                }
                break;

            case 'OUTSIDE':
                // Transição para OUTSIDE - verificar se estava em posição
                if (tokenState.lastBox !== 'OUTSIDE' && tokenState.isInPosition) {
                    const reason = score.trend.breakDown
                        ? 'Trend Breakdown Nuclear'
                        : 'Transição para OUTSIDE - Perda de condições';

                    return this.createExitDecision(
                        pool,
                        tokenState,
                        exitState,
                        score.trend.breakDown ? 'TREND_BREAKDOWN' : 'BOX_TRANSITION',
                        ExitUrgency.EXECUTE,
                        reason
                    );
                }
                break;
        }

        return { shouldExit: false, newExitState: exitState };
    }

    // ============================================
    // GREEN CANDLE RULE
    // ============================================

    private applyGreenCandleRule(
        pool: PoolData,
        tokenState: TokenStateForExit,
        exitState: ExitModuleState,
        decision: ExitDecision
    ): ExitDecision {
        // Emergência = ignorar vela verde
        if (exitState.pendingExitUrgency === ExitUrgency.EMERGENCY) {
            if (decision.signalData) {
                decision.signalData.waitedForGreenCandle = false;
            }
            return decision;
        }

        // Determinar cor da vela atual (aproximação)
        const candleColor = this.estimateCandleColor(pool, exitState);

        // Se vela verde OU timeout atingido, executar
        const waitingTime = exitState.waitingStartTime
            ? Date.now() - exitState.waitingStartTime
            : 0;

        const timeoutReached = waitingTime >= this.config.GREEN_CANDLE_TIMEOUT_MS;

        if (candleColor === 'GREEN' || timeoutReached) {
            exitState.waitingForGreenCandle = false;
            exitState.exitIntent = false;
            if (decision.signalData) {
                decision.signalData.waitedForGreenCandle = true;
            }

            if (timeoutReached) {
                console.log(`⏰ [${pool.symbol}] Timeout de vela verde atingido. Saindo.`);
            } else {
                console.log(`✅ [${pool.symbol}] Vela verde detectada. Executando saída.`);
            }

            return decision;
        }

        // Vela vermelha - aguardar
        if (!exitState.waitingStartTime) {
            exitState.waitingStartTime = Date.now();
        }
        exitState.waitingForGreenCandle = true;
        console.log(`🔴 [${pool.symbol}] Aguardando vela verde para sair...`);

        return {
            shouldExit: false,
            newExitState: exitState
        };
    }

    private estimateCandleColor(pool: PoolData, exitState: ExitModuleState): CandleColor {
        // Aproximação: se preço atual > preço anterior = verde
        if (exitState.lastPrice > 0 && pool.price > exitState.lastPrice) {
            return 'GREEN';
        }
        return 'RED';
    }

    // ============================================
    // HELPERS
    // ============================================

    private getOrCreateExitState(tokenState: TokenStateForExit, pool: PoolData): ExitModuleState {
        if (tokenState.exitState) {
            return { ...tokenState.exitState };
        }

        return {
            mode: 'NORMAL',
            exitIntent: false,
            waitingForGreenCandle: false,
            supertrend: {
                state: 'BULL',
                supportLine: pool.price * 0.85,
                resistanceLine: pool.price * 1.15,
                supportBreak: false,
                resistanceTouch: false,
                atrApprox: 0.05,
            },
            lastPrice: pool.price,
            lastTvl: pool.tvl,
            lastPriceTime: Date.now(),
            consecutiveDownCandles: 0,
        };
    }

    private createExitDecision(
        pool: PoolData,
        tokenState: TokenStateForExit,
        exitState: ExitModuleState,
        exitType: ExitType,
        urgency: ExitUrgency,
        reason: string
    ): ExitDecision {
        const pnlPercent = tokenState.entryPrice && tokenState.entryPrice > 0
            ? ((pool.price - tokenState.entryPrice) / tokenState.entryPrice) * 100
            : undefined;

        const signalData: ExitSignalData = {
            exitType,
            urgency,
            oldBox: tokenState.currentBox,
            reason,
            waitedForGreenCandle: false,
            details: {
                priceAtExit: pool.price,
                entryPrice: tokenState.entryPrice,
                pnlPercent,
                supertrend: exitState.supertrend,
                recoveryFibs: exitState.recoveryFibs,
            },
        };

        exitState.pendingExitType = exitType;
        exitState.pendingExitUrgency = urgency;
        exitState.pendingExitReason = reason;

        return {
            shouldExit: true,
            signalData,
            newExitState: exitState,
        };
    }

    private createEmergencyExit(
        pool: PoolData,
        tokenState: TokenStateForExit,
        exitState: ExitModuleState,
        rugData: RugDetection
    ): ExitDecision {
        const pnlPercent = tokenState.entryPrice && tokenState.entryPrice > 0
            ? ((pool.price - tokenState.entryPrice) / tokenState.entryPrice) * 100
            : undefined;

        exitState.mode = 'EMERGENCY';
        exitState.pendingExitUrgency = ExitUrgency.EMERGENCY;

        return {
            shouldExit: true,
            signalData: {
                exitType: 'RUG_EMERGENCY',
                urgency: ExitUrgency.EMERGENCY,
                oldBox: tokenState.currentBox,
                reason: `🚨 RUG DETECTADO: ${rugData.reason}`,
                waitedForGreenCandle: false,
                details: {
                    priceAtExit: pool.price,
                    entryPrice: tokenState.entryPrice,
                    pnlPercent,
                    rugData,
                },
            },
            newExitState: exitState,
        };
    }

    // ============================================
    // STATIC HELPERS
    // ============================================

    static createEmptyExitState(price: number, tvl: number): ExitModuleState {
        return {
            mode: 'NORMAL',
            exitIntent: false,
            waitingForGreenCandle: false,
            supertrend: {
                state: 'BULL',
                supportLine: price * 0.85,
                resistanceLine: price * 1.15,
                supportBreak: false,
                resistanceTouch: false,
                atrApprox: 0.05,
            },
            lastPrice: price,
            lastTvl: tvl,
            lastPriceTime: Date.now(),
            consecutiveDownCandles: 0,
        };
    }
}
