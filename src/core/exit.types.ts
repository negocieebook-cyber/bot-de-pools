/**
 * Exit Module Types
 * Módulo de saída avançado que opera como camada adicional sobre a estratégia 6-Box
 * 
 * Objetivos:
 * 1. Maximizar fees enquanto faz sentido ficar no pool
 * 2. Minimizar perda quando cenário vira contra (dump, rug)
 * 3. Sempre sair em vela verde, exceto rug
 */

// ============================================
// SUPERTREND (Simplificado)
// ============================================

export type SupertrendState = 'BULL' | 'BEAR';

export interface SupertrendData {
    state: SupertrendState;
    supportLine: number;          // Linha de suporte (quando BULL)
    resistanceLine: number;       // Linha de resistência (quando BEAR)
    supportBreak: boolean;        // Preço fechou abaixo do suporte
    resistanceTouch: boolean;     // Preço tocou/rompeu resistência
    atrApprox: number;            // ATR aproximado baseado em volatilidade
}

// ============================================
// MODOS E TIPOS DE SAÍDA
// ============================================

export type ExitMode = 'NORMAL' | 'RECOVERY' | 'EMERGENCY' | 'OUTSIDE';

export type ExitType =
    | 'TAKE_PROFIT'               // Lucro normal - fees atingido
    | 'STOP_LOSS'                 // Stop por perda
    | 'RECOVERY_FIB_TEAL'         // Recovery até Fib teal (0.51)
    | 'RECOVERY_FIB_YELLOW'       // Recovery até Fib yellow (0.49)
    | 'TIRED_COIN'                // Moeda exausta - sair no repique
    | 'RUG_EMERGENCY'             // Rug detectado - saída imediata
    | 'SUPERTREND_BREAK'          // Quebra de suporte Supertrend
    | 'TREND_BREAKDOWN'           // Trend breakdown nuclear
    | 'BOX_TRANSITION';           // Transição de Box para OUTSIDE

export enum ExitUrgency {
    PREPARE = 1,      // Box 5 - Preparar para saída
    CONSIDER = 2,     // Score baixando - considerar
    EXECUTE = 3,      // Executar saída (aguardar vela verde)
    EMERGENCY = 4     // Rug - sair IMEDIATAMENTE (ignorar vela verde)
}

// ============================================
// VELA (Candle)
// ============================================

export interface CandleData {
    open: number;
    close: number;
    high: number;
    low: number;
    timestamp: number;
}

export type CandleColor = 'GREEN' | 'RED';

// ============================================
// FIBONACCI DE SAÍDA
// ============================================

export interface ExitFibonacci {
    dumpHigh: number;             // Topo antes do dump
    dumpLow: number;              // Fundo do dump
    fibTeal: number;              // 0.51 - resistência moderada (alvo normal)
    fibYellow: number;            // 0.49 - resistência forte (alvo dump extremo)
    isDumpExtreme: boolean;       // Dump foi vertical/violento (>25% rápido)
    range: number;                // Tamanho do range (high - low)
}

// ============================================
// DETECÇÃO DE RUG
// ============================================

export interface RugDetection {
    isRug: boolean;
    priceDropPercent: number;     // Queda de preço %
    tvlDropPercent: number;       // Queda de TVL %
    timeWindowMs: number;         // Janela de tempo da queda
    reason: string;
}

// ============================================
// ESTADO DO MÓDULO DE SAÍDA
// ============================================

export interface ExitModuleState {
    mode: ExitMode;
    exitIntent: boolean;              // Saída marcada, aguardando vela verde
    waitingForGreenCandle: boolean;
    waitingStartTime?: number;        // Quando começou a esperar vela verde

    // Supertrend
    supertrend: SupertrendData;

    // Recovery Mode
    recoveryFibs?: ExitFibonacci;
    recoveryStartTime?: number;

    // Tracking para detecção
    lastPrice: number;
    lastTvl: number;
    lastPriceTime: number;
    consecutiveDownCandles: number;

    // Decisão pendente
    pendingExitType?: ExitType;
    pendingExitUrgency?: ExitUrgency;
    pendingExitReason?: string;
}

// ============================================
// CONFIGURAÇÃO DO MÓDULO
// ============================================

export interface ExitConfig {
    // Rug detection thresholds
    RUG_PRICE_DROP_THRESHOLD: number;     // 0.30 = 30% queda
    RUG_TVL_DROP_THRESHOLD: number;       // 0.40 = 40% queda TVL
    RUG_TIME_WINDOW_MS: number;           // 120000 = 2 min

    // Supertrend aproximado
    SUPERTREND_ATR_PERIODS: number;       // Períodos para ATR
    SUPERTREND_MULTIPLIER: number;        // Multiplicador do ATR

    // Fibonacci de recovery
    FIB_TEAL_LEVEL: number;               // 0.51
    FIB_YELLOW_LEVEL: number;             // 0.49
    DUMP_EXTREME_THRESHOLD: number;       // 0.25 = 25% = dump extremo

    // Take profit
    TARGET_FEE_PERCENT: number;           // 0.15 = 15% lucro mínimo

    // Vela verde timeout
    GREEN_CANDLE_TIMEOUT_MS: number;      // 300000 = 5 min timeout

    // Stop loss
    STOP_LOSS_PERCENT: number;            // 0.15 = 15% perda máxima
}

export const DEFAULT_EXIT_CONFIG: ExitConfig = {
    // Rug - valores conservadores para detectar rugs reais
    RUG_PRICE_DROP_THRESHOLD: 0.30,       // 30% queda de preço
    RUG_TVL_DROP_THRESHOLD: 0.40,         // 40% queda de TVL
    RUG_TIME_WINDOW_MS: 120000,           // 2 minutos

    // Supertrend simplificado
    SUPERTREND_ATR_PERIODS: 10,
    SUPERTREND_MULTIPLIER: 3.0,

    // Fibonacci
    FIB_TEAL_LEVEL: 0.51,
    FIB_YELLOW_LEVEL: 0.49,
    DUMP_EXTREME_THRESHOLD: 0.25,

    // Take profit
    TARGET_FEE_PERCENT: 0.15,

    // Vela verde
    GREEN_CANDLE_TIMEOUT_MS: 300000,      // 5 min

    // Stop loss
    STOP_LOSS_PERCENT: 0.15,
};

// ============================================
// DADOS PARA NOTIFICAÇÃO DE SAÍDA
// ============================================

export interface ExitSignalData {
    exitType: ExitType;
    urgency: ExitUrgency;
    oldBox: string;
    reason: string;
    waitedForGreenCandle: boolean;
    details: {
        priceAtExit: number;
        entryPrice?: number;
        pnlPercent?: number;
        supertrend?: SupertrendData;
        recoveryFibs?: ExitFibonacci;
        rugData?: RugDetection;
    };
}

// ============================================
// RESULTADO DA DECISÃO DE SAÍDA
// ============================================

export interface ExitDecision {
    shouldExit: boolean;
    signalData?: ExitSignalData;
    newExitState: ExitModuleState;
}
